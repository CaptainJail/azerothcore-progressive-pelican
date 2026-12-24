-- Forge of Azeroth — puente de economía FOC.
-- Procesa economy_operations (acore_characters): oro del personaje <-> FOC de la cuenta.
-- ALE lo ejecuta en el hilo del mundo para que el dinero de personajes en línea use Player.
-- Los importes se leen como texto para no depender de GetUInt64 (grandes en MySQL).

local PREFIX = "[ForjaEconomia]"
local POLL_MS = 1000
local BATCH = 8

local function log(message)
    print(PREFIX .. " " .. tostring(message))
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

local function sqlText(value)
    local text = tostring(value or ""):gsub("[\r\n]+", " ")
    if #text > 220 then text = text:sub(1, 220) end
    return text:gsub("'", "''")
end

local function findOnlinePlayer(guid)
    local ok, players = pcall(GetPlayersInWorld, 0, false)
    if not ok or not players then return nil end
    for _, player in ipairs(players) do
        if asInt(player:GetGUIDLow()) == guid then return player end
    end
    return nil
end

local function completeOperation(id)
    return CharDBQuery(string.format(
        "UPDATE economy_operations SET status='completed', error=NULL, processed_at=NOW() WHERE id=%d AND status='pending'", id))
end

local function failOperation(id, message)
    CharDBQuery(string.format(
        "UPDATE economy_operations SET status='failed', error='%s', processed_at=NOW() WHERE id=%d AND status='pending'",
        sqlText(message), id))
    log("Operación #" .. id .. " falló: " .. tostring(message))
end

local function refundReserved(accountId, amount)
    CharDBQuery(string.format(
        "UPDATE economy_wallets SET foc_reserved = foc_reserved - %d, foc_balance = foc_balance + %d WHERE account_id = %d AND foc_reserved >= %d",
        amount, amount, accountId, amount))
end

local function characterMoney(guid)
    local row = CharDBQuery(string.format("SELECT CAST(money AS CHAR) AS coins FROM characters WHERE guid=%d LIMIT 1", guid))
    if not row then return nil end
    return math.floor(tonumber(getText(row, 0)) or -1)
end

local function characterInfo(guid)
    local row = CharDBQuery(string.format("SELECT account, CAST(money AS CHAR) AS coins FROM characters WHERE guid=%d LIMIT 1", guid))
    if not row then return nil end
    local accountId = asInt(getUInt(row, 0))
    local online = findOnlinePlayer(guid)
    local money = 0
    if online then money = asInt(online:GetCoinage()) else money = math.floor(tonumber(getText(row, 1)) or 0) end
    return { accountId = accountId, money = money, player = online }
end

local function addGold(guid, player, copper)
    if player then
        player:ModifyMoney(copper)
        return true
    end
    CharDBQuery(string.format("UPDATE characters SET money = money + %d WHERE guid=%d", copper, guid))
    local after = characterMoney(guid)
    return after ~= nil and after >= copper
end

local function processGoldToFoc(id, accountId, guid, copper, foc)
    accountId = asInt(accountId); guid = asInt(guid); copper = asInt(copper); foc = asInt(foc)
    if foc <= 0 or copper <= 0 then return failOperation(id, "Importe de operación inválido.") end
    local character = characterInfo(guid)
    if not character then return failOperation(id, "El personaje ya no existe.") end
    if character.accountId ~= accountId then return failOperation(id, "El personaje no pertenece a la cuenta.") end
    if character.money < copper then return failOperation(id, "No tienes oro suficiente.") end
    local deducted, credited = false, false
    local success, err = pcall(function()
        if character.player then
            character.player:ModifyMoney(-copper)
            if asInt(character.player:GetCoinage()) > character.money - copper then
                error("No se pudo descontar el oro del personaje.")
            end
        else
            CharDBQuery(string.format("UPDATE characters SET money = money - %d WHERE guid=%d AND money >= %d", copper, guid, copper))
            local after = characterMoney(guid)
            if after == nil or after > character.money - copper then
                error("No se pudo descontar el oro del personaje.")
            end
        end
        deducted = true
        CharDBQuery(string.format(
            "INSERT INTO economy_wallets (account_id, foc_balance, foc_reserved) VALUES (%d, %d, 0) " ..
            "ON DUPLICATE KEY UPDATE foc_balance = foc_balance + %d", accountId, foc, foc))
        local wallet = CharDBQuery(string.format("SELECT CAST(foc_balance AS CHAR) AS balance FROM economy_wallets WHERE account_id=%d LIMIT 1", accountId))
        if not wallet or math.floor(tonumber(getText(wallet, 0)) or 0) < foc then
            error("No se pudo acreditar la cartera FOC.")
        end
        credited = true
        CharDBQuery(string.format(
            "INSERT INTO economy_ledger (account_id, character_guid, kind, foc_delta, gold_delta, ref_id) VALUES (%d, %d, 'exchange_gold_to_foc', %d, -%d, %d)",
            accountId, guid, foc, copper, id))
    end)
    if not success then
        if credited then
            CharDBQuery(string.format("UPDATE economy_wallets SET foc_balance = foc_balance - %d WHERE account_id=%d AND foc_balance >= %d", foc, accountId, foc))
        end
        if deducted then addGold(guid, character.player, copper) end
        return failOperation(id, "Error interno al comprar FOC: " .. tostring(err))
    end
    completeOperation(id)
    log(string.format("Oro→FOC op #%d: -%d cobre, +%d FOC (cuenta %d)", id, copper, foc, accountId))
end

local function processFocToGold(id, accountId, guid, copper, foc)
    accountId = asInt(accountId); guid = asInt(guid); copper = asInt(copper); foc = asInt(foc)
    if foc <= 0 or copper <= 0 then return failOperation(id, "Importe de operación inválido.") end
    local wallet = CharDBQuery(string.format("SELECT CAST(foc_reserved AS CHAR) AS reserved FROM economy_wallets WHERE account_id=%d LIMIT 1", accountId))
    if not wallet then return failOperation(id, "No se pudo leer la cartera FOC.") end
    local reservedBefore = math.floor(tonumber(getText(wallet, 0)) or 0)
    if reservedBefore < foc then
        return failOperation(id, "La reserva de FOC no es suficiente; contacta con administración.")
    end
    CharDBQuery(string.format(
        "UPDATE economy_wallets SET foc_reserved = foc_reserved - %d WHERE account_id = %d AND foc_reserved >= %d",
        foc, accountId, foc))
    local afterWallet = CharDBQuery(string.format("SELECT CAST(foc_reserved AS CHAR) AS reserved FROM economy_wallets WHERE account_id=%d LIMIT 1", accountId))
    if not afterWallet or math.floor(tonumber(getText(afterWallet, 0)) or 0) > reservedBefore - foc then
        return failOperation(id, "No se pudo consumir la reserva FOC; inténtalo de nuevo.")
    end
    local character = characterInfo(guid)
    if not character or character.accountId ~= accountId then
        refundReserved(accountId, foc)
        return failOperation(id, "El personaje ya no está disponible; se devolvieron los FOC.")
    end
    local success, err = pcall(function()
        if not addGold(guid, character.player, copper) then
            error("No se pudo entregar el oro al personaje.")
        end
        CharDBQuery(string.format(
            "INSERT INTO economy_ledger (account_id, character_guid, kind, foc_delta, gold_delta, ref_id) VALUES (%d, %d, 'exchange_foc_to_gold', -%d, %d, %d)",
            accountId, guid, foc, copper, id))
    end)
    if not success then
        -- Si el oro llegó a entregarse y falló el libro, el personaje conserva el oro; la reserva ya se consumió.
        if character.player and asInt(character.player:GetCoinage()) >= character.money + copper then
            refundReserved(accountId, foc)
        end
        return failOperation(id, "Error interno al vender FOC: " .. tostring(err))
    end
    completeOperation(id)
    log(string.format("FOC→Oro op #%d: -%d FOC, +%d cobre (cuenta %d)", id, foc, copper, accountId))
end

local function ProcessEconomyOperations()
    local ok, result = pcall(CharDBQuery,
        "SELECT id, account_id, character_guid, kind, CAST(amount_foc AS CHAR) AS foc_text, CAST(amount_copper AS CHAR) AS copper_text " ..
        "FROM economy_operations WHERE status='pending' ORDER BY id LIMIT " .. BATCH)
    if not ok or not result then return end
    local operations = {}
    repeat
        operations[#operations + 1] = {
            id = getUInt(result, 0),
            accountId = getUInt(result, 1),
            guid = getUInt(result, 2),
            kind = getText(result, 3),
            foc = math.floor(tonumber(getText(result, 4)) or 0),
            copper = math.floor(tonumber(getText(result, 5)) or 0),
        }
    until not result:NextRow()
    for _, op in ipairs(operations) do
        local success, err = pcall(function()
            if op.kind == "exchange_gold_to_foc" then
                processGoldToFoc(op.id, op.accountId, op.guid, op.copper, op.foc)
            elseif op.kind == "exchange_foc_to_gold" then
                processFocToGold(op.id, op.accountId, op.guid, op.copper, op.foc)
            else
                failOperation(op.id, "Tipo de operación económica no soportado.")
            end
        end)
        if not success then
            log("Error procesando operación #" .. op.id .. ": " .. tostring(err))
            failOperation(op.id, "Error interno: " .. tostring(err))
        end
    end
end

log("Puente de economía FOC cargado; sondeo cada " .. POLL_MS .. " ms.")
CreateLuaEvent(ProcessEconomyOperations, POLL_MS, 0)
