-- Forja del Reino — puente de compras de la tienda del launcher.
-- Lo escribe todo el estado del juego desde el hilo de worldserver:
--   * monturas: LearnSpell si el personaje está conectado; INSERT en character_spell si está desconectado.
--   * items: SendMail (correo del juego) tanto conectado como desconectado.
--   * oro: se descuenta del personaje; para conectados se usa Player:ModifyMoney.
--   * shop_character_state mantiene el oro real de los personajes conectados para la topbar.
-- La API crea pedidos en shop_orders; este script los procesa y escribe el resultado.

local PREFIX = "[ForjaTienda]"
local POLL_MS = 1000
local STATE_MS = 2000
local BATCH = 8

local function log(message)
    print(PREFIX .. " " .. tostring(message))
end

local function esc(value)
    return tostring(value or ""):gsub("'", "''")
end

local function trimError(value)
    local text = tostring(value or ""):gsub("[\r\n]+", " ")
    if #text > 240 then text = text:sub(1, 240) end
    return esc(text)
end

local function getUInt(row, index)
    local ok, value = pcall(row.GetUInt32, row, index)
    if ok and value then return value end
    return 0
end

local function getUInt64(row, index)
    local ok, value = pcall(row.GetUInt64, row, index)
    if ok and value then return value end
    return getUInt(row, index)
end

local function getText(row, index)
    local ok, value = pcall(row.GetString, row, index)
    if ok and value then return value end
    return ""
end

local function findOnlinePlayer(guid)
    local ok, players = pcall(GetPlayersInWorld, 0, false)
    if not ok or not players then return nil end
    for _, player in ipairs(players) do
        if player:GetGUIDLow() == guid then return player end
    end
    return nil
end

local function failOrder(id, message)
    CharDBExecute(string.format(
        "UPDATE shop_orders SET status='failed', error='%s', processed_at=NOW() WHERE id=%d",
        trimError(message), id))
    log("Pedido #" .. id .. " rechazado: " .. tostring(message))
end

local function completeOrder(id)
    CharDBExecute(string.format(
        "UPDATE shop_orders SET status='completed', error=NULL, processed_at=NOW() WHERE id=%d", id))
    log("Pedido #" .. id .. " completado")
end

local function updateOnlineState(guid, money, player)
    if not guid or not money then return end
    local level = player and player:GetLevel() or 0
    local race = player and player:GetRace() or 0
    local classId = player and player:GetClass() or 0
    local riding = player and player:GetSkillValue(762) or 0
    CharDBExecute(string.format(
        "INSERT INTO shop_character_state (guid, money, level, race, class, riding, online, updated_at) VALUES (%d, %d, %d, %d, %d, %d, 1, %d) " ..
        "ON DUPLICATE KEY UPDATE money=VALUES(money), level=VALUES(level), race=VALUES(race), class=VALUES(class), riding=VALUES(riding), online=1, updated_at=VALUES(updated_at)",
        guid, math.max(0, money), level, race, classId, riding, os.time()))
end

local function deliverMount(id, accountId, guid, spell, price)
    local character = CharDBQuery(string.format(
        "SELECT account, money FROM characters WHERE guid=%d LIMIT 1", guid))
    if not character then return failOrder(id, "El personaje ya no existe.") end
    if getUInt(character, 0) ~= accountId then return failOrder(id, "El personaje no pertenece a la cuenta del pedido.") end

    local player = findOnlinePlayer(guid)
    if player then
        if player:HasSpell(spell) then return failOrder(id, "Ya conoces esta montura.") end
        if player:GetCoinage() < price then return failOrder(id, "No tienes oro suficiente.") end
        player:LearnSpell(spell)
        if not player:HasSpell(spell) then return failOrder(id, "El servidor no pudo enseñarte la montura. No se ha cobrado oro.") end
        player:ModifyMoney(-price)
        updateOnlineState(guid, player:GetCoinage(), player)
        return completeOrder(id)
    end

    local known = CharDBQuery(string.format(
        "SELECT 1 FROM character_spell WHERE guid=%d AND spell=%d LIMIT 1", guid, spell))
    if known then return failOrder(id, "Ya conoces esta montura.") end
    if getUInt(character, 1) < price then return failOrder(id, "No tienes oro suficiente.") end

    CharDBQuery(string.format(
        "UPDATE characters SET money=money-%d WHERE guid=%d AND money>=%d", price, guid, price))
    CharDBQuery(string.format(
        "INSERT IGNORE INTO character_spell (guid, spell, specMask) VALUES (%d, %d, 1)", guid, spell))
    return completeOrder(id)
end

local function deliverItemByMail(id, guid, entry, quantity, price, itemName)
    local character = CharDBQuery(string.format("SELECT account, money FROM characters WHERE guid=%d LIMIT 1", guid))
    if not character then return failOrder(id, "El personaje ya no existe.") end

    local template = WorldDBQuery(string.format("SELECT entry, maxcount FROM item_template WHERE entry=%d LIMIT 1", entry))
    if not template then return failOrder(id, "El item ya no existe en el juego.") end
    local maxCount = getUInt(template, 1)
    if maxCount > 0 and quantity > maxCount then
        return failOrder(id, "La cantidad solicitada supera el máximo apilable del item.")
    end

    local player = findOnlinePlayer(guid)
    if player then
        if player:GetCoinage() < price then return failOrder(id, "No tienes oro suficiente.") end
        player:ModifyMoney(-price)
    else
        if getUInt(character, 1) < price then return failOrder(id, "No tienes oro suficiente.") end
        CharDBQuery(string.format(
            "UPDATE characters SET money=money-%d WHERE guid=%d AND money>=%d", price, guid, price))
    end

    local subject = "Compra en Forja del Reino"
    local bodyTemplate = "Has comprado {item} x{quantity}. El artículo llega por correo del reino. ¡Disfrútalo!"
    local settings = CharDBQuery("SELECT mail_subject, mail_body FROM shop_settings WHERE id=1 LIMIT 1")
    if settings then
        local configuredSubject = getText(settings, 0)
        local configuredBody = getText(settings, 1)
        if configuredSubject ~= "" then subject = configuredSubject end
        if configuredBody ~= "" then bodyTemplate = configuredBody end
    end
    local body = (bodyTemplate:gsub("{item}", tostring(itemName)):gsub("{quantity}", tostring(quantity)))
    local ok, itemGuid = pcall(SendMail, subject, body, guid, 0, 61, 0, 0, 0, entry, quantity)
    if not ok or not itemGuid then
        if player then player:ModifyMoney(price)
        else CharDBQuery(string.format("UPDATE characters SET money=money+%d WHERE guid=%d", price, guid)) end
        return failOrder(id, "No se pudo enviar el correo del juego. Se ha devuelto el oro.")
    end
    if player then updateOnlineState(guid, player:GetCoinage(), player) end
    return completeOrder(id)
end

local function processOrder(id, accountId, guid, kind, refId, quantity, price, itemName)
    if kind == "mount" then
        return deliverMount(id, accountId, guid, refId, price)
    elseif kind == "item_mail" then
        return deliverItemByMail(id, guid, refId, quantity, price, itemName)
    end
    return failOrder(id, "Tipo de producto no soportado.")
end

local function ProcessOrders()
    local settings = CharDBQuery("SELECT enabled FROM shop_settings WHERE id=1 LIMIT 1")
    if settings and getUInt(settings, 0) == 0 then return end
    local ok, result = pcall(CharDBQuery,
        "SELECT id, account_id, guid, kind, ref_id, quantity, price_copper, item_name " ..
        "FROM shop_orders WHERE status='pending' ORDER BY id LIMIT " .. BATCH)
    if not ok or not result then return end
    local orders = {}
    repeat
        orders[#orders + 1] = {
            id = getUInt(result, 0),
            accountId = getUInt(result, 1),
            guid = getUInt(result, 2),
            kind = getText(result, 3),
            refId = getUInt(result, 4),
            quantity = getUInt(result, 5),
            price = getUInt(result, 6),
            name = getText(result, 7),
        }
    until not result:NextRow()
    for _, order in ipairs(orders) do
        local success, err = pcall(processOrder, order.id, order.accountId, order.guid, order.kind, order.refId, order.quantity, order.price, order.name)
        if not success then
            log("Error procesando pedido #" .. order.id .. ": " .. tostring(err))
            failOrder(order.id, "Error interno del servidor: " .. tostring(err))
        end
    end
end

local function SyncOnlineState()
    local ok, players = pcall(GetPlayersInWorld, 0, false)
    if not ok or not players then return end
    local onlineCount = 0
    for _, player in ipairs(players) do
        onlineCount = onlineCount + 1
        updateOnlineState(player:GetGUIDLow(), player:GetCoinage(), player)
    end
    CharDBExecute(string.format(
        "INSERT INTO shop_bridge_heartbeat (id, last_seen, online_players) VALUES (1, %d, %d) " ..
        "ON DUPLICATE KEY UPDATE last_seen=VALUES(last_seen), online_players=VALUES(online_players)",
        os.time(), onlineCount))
end

log("Puente de tienda cargado; sondeo de pedidos cada " .. POLL_MS .. " ms.")
CreateLuaEvent(ProcessOrders, POLL_MS, 0)
CreateLuaEvent(SyncOnlineState, STATE_MS, 0)
