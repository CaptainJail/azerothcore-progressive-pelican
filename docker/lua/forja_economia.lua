-- Forge of Azeroth — puente de economía FOC.
-- Procesa economy_operations (acore_characters): oro del personaje <-> FOC de la cuenta.
-- Lo ejecuta ALE en el hilo del mundo para que el dinero de personajes en línea use Player.

local PREFIX = "[ForjaEconomia]"
local POLL_MS = 1000
local BATCH = 8

local function log(message)
    print(PREFIX .. " " .. tostring(message))
end

local function getUInt(row, index)
    local ok, value = pcall(row.GetUInt32, row, index)
    if ok and value then return value end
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
        if player:GetGUIDLow() == guid then return player end
    end
    return nil
end

local function completeOperation(id)
    CharDBExecute(string.format(
        "UPDATE economy_operations SET status='completed', error=NULL, processed_at=NOW() WHERE id=%d AND status='pending'", id))
end

local function failOperation(id, message)
    CharDBExecute(string.format(
        "UPDATE economy_operations SET status='failed', error='%s', processed_at=NOW() WHERE id=%d AND status='pending'",
        sqlText(message), id))
    log("Operación #" .. id .. " falló: " .. tostring(message))
end

local function refundReserved(accountId, amount)
    CharDBExecute(string.format(
        "UPDATE economy_wallets SET foc_reserved = foc_reserved - %d, foc_balance = foc_balance + %d WHERE account_id = %d AND foc_reserved >= %d",
        amount, amount, accountId, amount))
end

local function characterInfo(guid)
    local row = CharDBQuery(string.format("SELECT account, money FROM characters WHERE guid=%d LIMIT 1", guid))
    if not row then return nil end
    local accountId = getUInt(row, 0)
    local money = 0
    local online = findOnlinePlayer(guid)
    if online then
        money = online:GetCoinage()
    else
        local ok, coins = pcall(row.GetUInt64, row, 1)
        if ok and coins then money = coins else money = getUInt(row, 1) end
    end
    return { accountId = accountId, money = money, player = online }
end

local function processGoldToFoc(id, accountId, guid, copper, foc)
    local character = characterInfo(guid)
    if not character then return failOperation(id, "El personaje ya no existe.") end
    if character.accountId ~= accountId then return failOperation(id, "El personaje no pertenece a la cuenta.") end
    if character.money < copper then return failOperation(id, "No tienes oro suficiente.") end
    local success, err = pcall(function()
        if character.player then
            character.player:ModifyMoney(-copper)
            if character.player:GetCoinage() > character.money - copper then
                error("No se pudo descontar el oro del personaje.")
            end
        else
            CharDBExecute(string.format("UPDATE characters SET money = money - %d WHERE guid=%d AND money >= %d", copper, guid, copper))
        end
        CharDBExecute(string.format(
            "INSERT INTO economy_wallets (account_id, foc_balance, foc_reserved) VALUES (%d, %d, 0) " ..
            "ON DUPLICATE KEY UPDATE foc_balance = foc_balance + %d",
            accountId, foc, foc))
    end)
    if not success then
        -- Si el oro se descontó pero falló el abono, devolver el oro al personaje.
        if character.player then character.player:ModifyMoney(copper)
        else CharDBExecute(string.format("UPDATE characters SET money = money + %d WHERE guid=%d", copper, guid)) end
        return failOperation(id, "Error interno al acreditar FOC: " .. tostring(err))
    end
    CharDBExecute(string.format(
        "INSERT INTO economy_ledger (account_id, character_guid, kind, foc_delta, gold_delta, ref_id) VALUES (%d, %d, 'exchange_gold_to_foc', %d, -%d, %d)",
        accountId, guid, foc, copper, id))
    completeOperation(id)
    log(string.format("Oro→FOC op #%d: -%d cobre, +%d FOC (cuenta %d)", id, copper, foc, accountId))
end

local function processFocToGold(id, accountId, guid, copper, foc)
    local wallet = CharDBQuery(string.format("SELECT foc_reserved FROM economy_wallets WHERE account_id=%d LIMIT 1", accountId))
    if not wallet then return failOperation(id, "No se pudo leer la cartera FOC.") end
    local reservedBefore = 0
    local okU64, value = pcall(wallet.GetUInt64, wallet, 0)
    if okU64 and value then reservedBefore = value else reservedBefore = getUInt(wallet, 0) end
    if reservedBefore < foc then
        return failOperation(id, "La reserva de FOC no es suficiente; contacta con administración.")
    end
    local reserved = CharDBExecute(string.format(
        "UPDATE economy_wallets SET foc_reserved = foc_reserved - %d WHERE account_id = %d AND foc_reserved >= %d",
        foc, accountId, foc))
    local character = characterInfo(guid)
    if not character then
        refundReserved(accountId, foc)
        return failOperation(id, "El personaje ya no existe; se devolvieron los FOC.")
    end
    if character.accountId ~= accountId then
        refundReserved(accountId, foc)
        return failOperation(id, "El personaje no pertenece a la cuenta; se devolvieron los FOC.")
    end
    local success, err = pcall(function()
        if character.player then
            character.player:ModifyMoney(copper)
        else
            CharDBExecute(string.format("UPDATE characters SET money = money + %d WHERE guid=%d", copper, guid))
        end
    end)
    if not success then
        refundReserved(accountId, foc)
        return failOperation(id, "No se pudo entregar el oro; se devolvieron los FOC. " .. tostring(err))
    end
    CharDBExecute(string.format(
        "INSERT INTO economy_ledger (account_id, character_guid, kind, foc_delta, gold_delta, ref_id) VALUES (%d, %d, 'exchange_foc_to_gold', -%d, %d, %d)",
        accountId, guid, foc, copper, id))
    completeOperation(id)
    log(string.format("FOC→Oro op #%d: -%d FOC, +%d cobre (cuenta %d)", id, foc, copper, accountId))
end

local function ProcessEconomyOperations()
    local ok, result = pcall(CharDBQuery,
        "SELECT id, account_id, character_guid, kind, amount_foc, amount_copper " ..
        "FROM economy_operations WHERE status='pending' ORDER BY id LIMIT " .. BATCH)
    if not ok or not result then return end
    local operations = {}
    repeat
        operations[#operations + 1] = {
            id = getUInt(result, 0),
            accountId = getUInt(result, 1),
            guid = getUInt(result, 2),
            kind = getText(result, 3),
            foc = 0,
            copper = 0,
        }
        local op = operations[#operations]
        local okF, foc = pcall(result.GetUInt64, result, 4)
        op.foc = (okF and foc) or getUInt(result, 4)
        local okC, copper = pcall(result.GetUInt64, result, 5)
        op.copper = (okC and copper) or getUInt(result, 5)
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
