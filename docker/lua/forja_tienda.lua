-- Forge of Azeroth — puente de compras de la tienda del launcher.
-- Lo escribe todo el estado del juego desde el hilo de worldserver:
--   * monturas: LearnSpell si el personaje está conectado; INSERT en character_spell si está desconectado.
--   * items: SendMail (correo del juego) tanto conectado como desconectado.
--   * oro: se descuenta del personaje; para conectados se usa Player:ModifyMoney.
--   * FOC: los precios se guardan en centiFOC (1 FOC = 100). La API reserva el saldo al crear
--     el pedido (foc_balance_centi -= precio, foc_reserved_centi += precio); este puente consume
--     la reserva al entregar o la devuelve al saldo si el pedido falla.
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

local function asInt(value)
    return math.floor(tonumber(value) or 0)
end

local function getUInt(row, index)
    local ok, value = pcall(row.GetUInt32, row, index)
    if ok and value then return asInt(value) end
    return 0
end

local function getText(row, index)
    local ok, value = pcall(row.GetString, row, index)
    if ok and value then return value end
    return ""
end

local function formatFoc(centi)
    local value = asInt(centi)
    local sign = value < 0 and "-" or ""
    local absolute = math.abs(value)
    local whole = math.floor(absolute / 100)
    local fraction = absolute % 100
    if fraction == 0 then return sign .. tostring(whole) end
    if fraction % 10 == 0 then return string.format("%s%d.%d", sign, whole, fraction / 10) end
    return string.format("%s%d.%02d", sign, whole, fraction)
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
    CharDBQuery(string.format(
        "UPDATE shop_orders SET status='failed', error='%s', processed_at=NOW() WHERE id=%d AND status='pending'",
        trimError(message), id))
    log("Pedido #" .. id .. " rechazado: " .. tostring(message))
end

local function completeOrder(id)
    CharDBQuery(string.format(
        "UPDATE shop_orders SET status='completed', error=NULL, processed_at=NOW() WHERE id=%d AND status='pending'", id))
    log("Pedido #" .. id .. " completado")
end

local function updateOnlineState(guid, money, player)
    if not guid or not money then return end
    local level = player and player:GetLevel() or 0
    local race = player and player:GetRace() or 0
    local classId = player and player:GetClass() or 0
    local riding = player and player:GetSkillValue(762) or 0
    CharDBQuery(string.format(
        "INSERT INTO shop_character_state (guid, money, level, race, class, riding, online, updated_at) VALUES (%d, %d, %d, %d, %d, %d, 1, %d) " ..
        "ON DUPLICATE KEY UPDATE money=VALUES(money), level=VALUES(level), race=VALUES(race), class=VALUES(class), riding=VALUES(riding), online=1, updated_at=VALUES(updated_at)",
        guid, math.max(0, money), level, race, classId, riding, os.time()))
end

local function walletReserved(accountId)
    local row = CharDBQuery(string.format(
        "SELECT CAST(foc_reserved_centi AS CHAR) AS reserved FROM economy_wallets WHERE account_id=%d LIMIT 1", accountId))
    if not row then return nil end
    local value = tonumber(getText(row, 0))
    if value == nil then return nil end
    return math.floor(value)
end

-- La API ya descontó el saldo y lo reflejó en foc_reserved_centi. Consumimos esa reserva.
local function captureFocReservation(accountId, amount)
    if amount <= 0 then return true end
    local before = walletReserved(accountId)
    if before == nil or before < amount then return false end
    CharDBQuery(string.format(
        "UPDATE economy_wallets SET foc_reserved_centi = foc_reserved_centi - %d WHERE account_id = %d AND foc_reserved_centi >= %d",
        amount, accountId, amount))
    local after = walletReserved(accountId)
    return after ~= nil and after <= before - amount
end

-- Si la reserva ya se consumió y la entrega falla, devolvemos el saldo al disponible.
local function refundCapturedFoc(accountId, amount)
    if amount <= 0 then return end
    CharDBQuery(string.format(
        "UPDATE economy_wallets SET foc_balance_centi = foc_balance_centi + %d WHERE account_id = %d",
        amount, accountId))
end

-- Si el pedido falla antes de consumir la reserva, devolvemos esta al saldo disponible.
local function releaseFocReservation(accountId, amount)
    if amount <= 0 then return end
    CharDBQuery(string.format(
        "UPDATE economy_wallets SET foc_reserved_centi = foc_reserved_centi - %d, foc_balance_centi = foc_balance_centi + %d WHERE account_id = %d AND foc_reserved_centi >= %d",
        amount, amount, accountId, amount))
end

local function recordFocPurchase(order)
    if order.priceFoc <= 0 then return end
    CharDBQuery(string.format(
        "INSERT INTO economy_ledger (account_id, character_guid, kind, foc_delta_centi, gold_delta, ref_id) VALUES (%d, %d, 'shop_purchase', -%d, 0, %d)",
        order.accountId, order.guid, order.priceFoc, order.id))
end

local function characterMoneyRow(guid)
    local row = CharDBQuery(string.format(
        "SELECT account, CAST(money AS CHAR) AS money FROM characters WHERE guid=%d LIMIT 1", guid))
    if not row then return nil end
    local money = tonumber(getText(row, 1))
    if money == nil then return nil end
    return { account = getUInt(row, 0), money = math.floor(money) }
end

-- Devuelve true si entrega la montura, o nil y el motivo si no puede.
local function deliverMount(order)
    local character = characterMoneyRow(order.guid)
    if not character then return nil, "El personaje ya no existe." end
    if character.account ~= order.accountId then return nil, "El personaje no pertenece a la cuenta del pedido." end
    local spell = order.refId
    local player = findOnlinePlayer(order.guid)

    if player then
        if player:HasSpell(spell) then return nil, "Ya conoces esta montura." end
        if order.currency == "gold" then
            if player:GetCoinage() < order.priceCopper then return nil, "No tienes oro suficiente." end
            player:LearnSpell(spell)
            if not player:HasSpell(spell) then return nil, "El servidor no pudo enseñarte la montura. No se ha cobrado oro." end
            player:ModifyMoney(-order.priceCopper)
            updateOnlineState(order.guid, player:GetCoinage(), player)
        else
            player:LearnSpell(spell)
            if not player:HasSpell(spell) then return nil, "El servidor no pudo enseñarte la montura. No se ha cobrado FOC." end
        end
        return true
    end

    local known = CharDBQuery(string.format(
        "SELECT 1 FROM character_spell WHERE guid=%d AND spell=%d LIMIT 1", order.guid, spell))
    if known then return nil, "Ya conoces esta montura." end

    if order.currency == "gold" then
        if character.money < order.priceCopper then return nil, "No tienes oro suficiente." end
        CharDBQuery(string.format(
            "UPDATE characters SET money=money-%d WHERE guid=%d AND money>=%d", order.priceCopper, order.guid, order.priceCopper))
        local after = characterMoneyRow(order.guid)
        if not after or after.money > character.money - order.priceCopper then
            return nil, "No se pudo descontar el oro del personaje."
        end
    end

    CharDBQuery(string.format(
        "INSERT IGNORE INTO character_spell (guid, spell, specMask) VALUES (%d, %d, 1)", order.guid, spell))
    local learned = CharDBQuery(string.format(
        "SELECT 1 FROM character_spell WHERE guid=%d AND spell=%d LIMIT 1", order.guid, spell))
    if not learned then
        if order.currency == "gold" then
            CharDBQuery(string.format("UPDATE characters SET money=money+%d WHERE guid=%d", order.priceCopper, order.guid))
        end
        return nil, "No se pudo guardar la montura en el personaje."
    end
    return true
end

-- Devuelve true si envía el correo, o nil y el motivo si no puede. El oro se devuelve aquí si falla.
local function deliverItemByMail(order)
    local character = characterMoneyRow(order.guid)
    if not character then return nil, "El personaje ya no existe." end
    if character.account ~= order.accountId then return nil, "El personaje no pertenece a la cuenta del pedido." end

    local template = WorldDBQuery(string.format("SELECT entry, maxcount FROM item_template WHERE entry=%d LIMIT 1", order.refId))
    if not template then return nil, "El item ya no existe en el juego." end
    local maxCount = getUInt(template, 1)
    if maxCount > 0 and order.quantity > maxCount then
        return nil, "La cantidad solicitada supera el máximo apilable del item."
    end

    local player = findOnlinePlayer(order.guid)
    if order.currency == "gold" then
        if player then
            if player:GetCoinage() < order.priceCopper then return nil, "No tienes oro suficiente." end
            player:ModifyMoney(-order.priceCopper)
        else
            if character.money < order.priceCopper then return nil, "No tienes oro suficiente." end
            CharDBQuery(string.format(
                "UPDATE characters SET money=money-%d WHERE guid=%d AND money>=%d", order.priceCopper, order.guid, order.priceCopper))
            local after = characterMoneyRow(order.guid)
            if not after or after.money > character.money - order.priceCopper then
                return nil, "No se pudo descontar el oro del personaje."
            end
        end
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
    local body = (bodyTemplate:gsub("{item}", tostring(order.itemName)):gsub("{quantity}", tostring(order.quantity)))
    local ok, itemGuid = pcall(SendMail, subject, body, order.guid, 0, 61, 0, 0, 0, order.refId, order.quantity)
    if not ok or not itemGuid then
        if order.currency == "gold" then
            if player then player:ModifyMoney(order.priceCopper)
            else CharDBQuery(string.format("UPDATE characters SET money=money+%d WHERE guid=%d", order.priceCopper, order.guid)) end
        end
        return nil, order.currency == "gold"
            and "No se pudo enviar el correo del juego. Se ha devuelto el oro."
            or "No se pudo enviar el correo del juego. Se ha devuelto el saldo FOC."
    end
    if player and order.currency == "gold" then updateOnlineState(order.guid, player:GetCoinage(), player) end
    return true
end

local function deliver(order)
    if order.kind == "mount" then return deliverMount(order) end
    if order.kind == "item_mail" then return deliverItemByMail(order) end
    return nil, "Tipo de producto no soportado."
end

local function processGoldOrder(order)
    local delivered = false
    local ok, err = pcall(function()
        local success, message = deliver(order)
        if not success then
            failOrder(order.id, message or "No se pudo entregar el producto.")
            return
        end
        delivered = true
        completeOrder(order.id)
    end)
    if not ok then
        if delivered then
            log("Error completando el pedido de oro #" .. order.id .. ": " .. tostring(err))
            pcall(completeOrder, order.id)
        else
            failOrder(order.id, "Error interno del servidor: " .. tostring(err))
        end
    end
end

local function processFocOrder(order)
    if order.priceFoc < 0 then
        failOrder(order.id, "Precio FOC inválido.")
        return
    end
    if not captureFocReservation(order.accountId, order.priceFoc) then
        failOrder(order.id, "No se pudo consumir la reserva de FOC. Contacta con administración.")
        return
    end

    local delivered = false
    local ok, err = pcall(function()
        local success, message = deliver(order)
        if not success then
            refundCapturedFoc(order.accountId, order.priceFoc)
            failOrder(order.id, message or "No se pudo entregar el producto.")
            return
        end
        delivered = true
        recordFocPurchase(order)
        completeOrder(order.id)
    end)
    if not ok then
        if delivered then
            -- El artículo ya está entregado: no se convierte en fallo ni se devuelve el saldo.
            log("Error registrando el pedido FOC #" .. order.id .. ": " .. tostring(err))
            pcall(recordFocPurchase, order)
            pcall(completeOrder, order.id)
        else
            refundCapturedFoc(order.accountId, order.priceFoc)
            failOrder(order.id, "Error interno del servidor: " .. tostring(err))
        end
    end
end

local function processOrder(order)
    if order.currency == "foc" then
        processFocOrder(order)
    elseif order.currency == "gold" then
        processGoldOrder(order)
    else
        failOrder(order.id, "Moneda de pago no soportada.")
    end
end

local function ProcessOrders()
    local settings = CharDBQuery("SELECT enabled FROM shop_settings WHERE id=1 LIMIT 1")
    if settings and getUInt(settings, 0) == 0 then return end
    local ok, result = pcall(CharDBQuery,
        "SELECT id, account_id, guid, kind, ref_id, quantity, CAST(price_copper AS CHAR) AS copper_text, currency, CAST(price_foc_centi AS CHAR) AS foc_text, item_name " ..
        "FROM shop_orders WHERE status='pending' ORDER BY id LIMIT " .. BATCH)
    if not ok or not result then return end
    local orders = {}
    repeat
        local priceCopper = tonumber(getText(result, 6))
        local priceFoc = tonumber(getText(result, 8))
        orders[#orders + 1] = {
            id = getUInt(result, 0),
            accountId = getUInt(result, 1),
            guid = getUInt(result, 2),
            kind = getText(result, 3),
            refId = getUInt(result, 4),
            quantity = getUInt(result, 5),
            priceCopper = math.max(0, math.floor(priceCopper or 0)),
            currency = getText(result, 7),
            priceFoc = math.max(0, math.floor(priceFoc or 0)),
            itemName = getText(result, 9),
        }
    until not result:NextRow()
    for _, order in ipairs(orders) do
        local success, err = pcall(processOrder, order)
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
    CharDBQuery(string.format(
        "INSERT INTO shop_bridge_heartbeat (id, last_seen, online_players) VALUES (1, %d, %d) " ..
        "ON DUPLICATE KEY UPDATE last_seen=VALUES(last_seen), online_players=VALUES(online_players)",
        os.time(), onlineCount))
end

log("Puente de tienda cargado; sondeo de pedidos cada " .. POLL_MS .. " ms.")
CreateLuaEvent(ProcessOrders, POLL_MS, 0)
CreateLuaEvent(SyncOnlineState, STATE_MS, 0)
