-- Forge of Azeroth — puente de economía FOC.
-- Procesa economy_operations (acore_characters): oro del personaje <-> FOC de la cuenta.
-- ALE lo ejecuta en el hilo del mundo para que el dinero de personajes en línea use Player.
-- Los importes se leen como texto para no depender de GetUInt64 (grandes en MySQL).

local PREFIX = "[ForjaEconomia]"
local POLL_MS = 1000
local BATCH = 8
local MAX_CHARACTER_MONEY = 2147483646
local MAX_WALLET_CENTI = 9000000000000000

local function log(message)
    print(PREFIX .. " " .. tostring(message))
end

local function asInt(value)
    return math.floor(tonumber(value) or 0)
end

--- Los importes FOC se guardan en centiFOC (1 FOC = 100); solo se formatean para los logs.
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
    local text = tostring(value or ""):gsub("[\r\n]+", " "):gsub("\\", "\\\\"):gsub("'", "''")
    if #text > 220 then text = text:sub(1, 220) end
    return text
end

local function findOnlinePlayer(guid)
    local ok, players = pcall(GetPlayersInWorld, 0, false)
    if not ok or not players then return nil end
    for _, player in ipairs(players) do
        if asInt(player:GetGUIDLow()) == guid then return player end
    end
    return nil
end

local function claimOperation(id)
    CharDBQuery(string.format(
        "UPDATE economy_operations SET status='processing' WHERE id=%d AND status='pending'", id))
    local row = CharDBQuery(string.format("SELECT status FROM economy_operations WHERE id=%d LIMIT 1", id))
    return row ~= nil and getText(row, 0) == "processing"
end

local function completeOperation(id)
    CharDBQuery(string.format(
        "UPDATE economy_operations SET status='completed', error=NULL, processed_at=NOW() WHERE id=%d AND status='processing'", id))
end

local function failOperation(id, message)
    CharDBQuery(string.format(
        "UPDATE economy_operations SET status='failed', error='%s', processed_at=NOW() WHERE id=%d AND status='processing'",
        sqlText(message), id))
    log("Operación #" .. id .. " falló: " .. tostring(message))
end

local function characterMoneyRow(guid)
    local row = CharDBQuery(string.format("SELECT CAST(money AS CHAR) AS coins FROM characters WHERE guid=%d LIMIT 1", guid))
    if not row then return nil end
    local money = tonumber(getText(row, 0))
    if money == nil then return nil end
    return math.floor(money)
end

local function characterMoney(guid)
    local value = characterMoneyRow(guid)
    return value == nil and -1 or value
end

-- Total de cartera = disponible + reservado. Las reservas/liberaciones de la API
-- conservan el total, así que sirve para verificar capturas concurrentes.
local function walletTotals(accountId)
    local row = CharDBQuery(string.format(
        "SELECT CAST(foc_balance_centi AS CHAR) AS balance, CAST(foc_reserved_centi AS CHAR) AS reserved FROM economy_wallets WHERE account_id=%d LIMIT 1", accountId))
    if not row then return nil end
    local balance, reserved = tonumber(getText(row, 0)), tonumber(getText(row, 1))
    if balance == nil or reserved == nil then return nil end
    balance, reserved = math.floor(balance), math.floor(reserved)
    return { balance = balance, reserved = reserved, total = balance + reserved }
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
    if copper < 0 then return false end
    if copper == 0 then return true end
    if player then
        local before = asInt(player:GetCoinage())
        if before > MAX_CHARACTER_MONEY - copper then return false end
        player:ModifyMoney(copper)
        return asInt(player:GetCoinage()) == before + copper
    end
    local before = characterMoneyRow(guid)
    if not before or before > MAX_CHARACTER_MONEY - copper then return false end
    CharDBQuery(string.format(
        "UPDATE characters SET money = money + %d WHERE guid=%d AND money = %d", copper, guid, before))
    local after = characterMoneyRow(guid)
    return after ~= nil and after == before + copper
end

local function deductGold(guid, player, copper)
    if copper < 0 then return false end
    if copper == 0 then return true end
    if player then
        local before = asInt(player:GetCoinage())
        if before < copper then return false end
        player:ModifyMoney(-copper)
        return asInt(player:GetCoinage()) == before - copper
    end
    local before = characterMoneyRow(guid)
    if not before or before < copper then return false end
    CharDBQuery(string.format(
        "UPDATE characters SET money = money - %d WHERE guid=%d AND money = %d", copper, guid, before))
    local after = characterMoneyRow(guid)
    return after ~= nil and after == before - copper
end

local function processGoldToFoc(id, accountId, guid, copper, foc)
    accountId = asInt(accountId); guid = asInt(guid); copper = asInt(copper); foc = asInt(foc)
    if foc <= 0 or copper <= 0 then return failOperation(id, "Importe de operación inválido.") end
    local character = characterInfo(guid)
    if not character then return failOperation(id, "El personaje ya no existe.") end
    if character.accountId ~= accountId then return failOperation(id, "El personaje no pertenece a la cuenta.") end
    if copper > MAX_CHARACTER_MONEY then return failOperation(id, "El importe de oro supera el máximo del juego.") end
    if not deductGold(guid, character.player, copper) then
        return failOperation(id, "No tienes oro suficiente o no se pudo descontar el oro.")
    end
    local function refundGold(reason)
        if not addGold(guid, character.player, copper) then
            log("CRÍTICO: operación #" .. id .. " descontó oro y no pudo devolverlo: " .. tostring(reason))
        end
    end
    local before = walletTotals(accountId) or { balance = 0, reserved = 0, total = 0 }
    if before.total > MAX_WALLET_CENTI - foc then
        refundGold("cartera llena")
        return failOperation(id, "La cartera FOC alcanzó el máximo permitido.")
    end
    -- Asiento primero (clave única por tipo+operación), luego crédito verificado.
    CharDBQuery(string.format(
        "INSERT INTO economy_ledger (account_id, character_guid, kind, foc_delta_centi, gold_delta, ref_id) VALUES (%d, %d, 'exchange_gold_to_foc', %d, -%d, %d)",
        accountId, guid, foc, copper, id))
    local ledger = CharDBQuery(string.format(
        "SELECT id FROM economy_ledger WHERE kind='exchange_gold_to_foc' AND ref_id=%d LIMIT 1", id))
    if not ledger then
        refundGold("no se pudo registrar el libro")
        return failOperation(id, "No se pudo registrar el intercambio en el libro mayor; se devolvió el oro.")
    end
    CharDBQuery(string.format(
        "INSERT INTO economy_wallets (account_id, foc_balance_centi, foc_reserved_centi) VALUES (%d, %d, 0) " ..
        "ON DUPLICATE KEY UPDATE foc_balance_centi = foc_balance_centi + %d", accountId, foc, foc))
    local after = walletTotals(accountId)
    if after == nil or after.total ~= before.total + foc then
        CharDBQuery(string.format(
            "DELETE FROM economy_ledger WHERE kind='exchange_gold_to_foc' AND ref_id=%d", id))
        refundGold("no se pudo acreditar la cartera")
        return failOperation(id, "No se pudo acreditar la cartera FOC; se devolvió el oro.")
    end
    completeOperation(id)
    log(string.format("Oro→FOC op #%d: -%d cobre, +%s FOC (cuenta %d)", id, copper, formatFoc(foc), accountId))
end

local function processFocToGold(id, accountId, guid, copper, foc)
    accountId = asInt(accountId); guid = asInt(guid); copper = asInt(copper); foc = asInt(foc)
    if foc <= 0 or copper <= 0 then return failOperation(id, "Importe de operación inválido.") end
    if copper > MAX_CHARACTER_MONEY then return failOperation(id, "El importe de oro supera el máximo del juego.") end
    local character = characterInfo(guid)
    if not character or character.accountId ~= accountId then
        return failOperation(id, "El personaje ya no está disponible o no pertenece a la cuenta.")
    end
    local before = walletTotals(accountId)
    if before == nil or before.reserved < foc then
        return failOperation(id, "La reserva de FOC no es suficiente; contacta con administración.")
    end
    CharDBQuery(string.format(
        "UPDATE economy_wallets SET foc_reserved_centi = foc_reserved_centi - %d WHERE account_id = %d AND foc_reserved_centi >= %d",
        foc, accountId, foc))
    local afterConsume = walletTotals(accountId)
    if afterConsume == nil or afterConsume.total ~= before.total - foc then
        return failOperation(id, "No se pudo consumir la reserva FOC; inténtalo de nuevo.")
    end
    local function refundConsumed(reason)
        local current = walletTotals(accountId)
        if current == nil then
            log("CRÍTICO: operación #" .. id .. " no pudo leer cartera para devolver FOC: " .. tostring(reason))
            return false
        end
        CharDBQuery(string.format(
            "UPDATE economy_wallets SET foc_balance_centi = foc_balance_centi + %d WHERE account_id = %d",
            foc, accountId))
        local restored = walletTotals(accountId)
        local ok = restored ~= nil and restored.total == current.total + foc
        if not ok then
            log("CRÍTICO: operación #" .. id .. " consumió FOC y no pudo devolverlo: " .. tostring(reason))
        end
        return ok
    end
    if not addGold(guid, character.player, copper) then
        local refunded = refundConsumed("no se pudo entregar oro")
        return failOperation(id, refunded
            and "No se pudo entregar el oro al personaje. Se devolvieron los FOC."
            or "No se pudo entregar el oro ni devolver los FOC; contacta con administración.")
    end
    CharDBQuery(string.format(
        "INSERT INTO economy_ledger (account_id, character_guid, kind, foc_delta_centi, gold_delta, ref_id) VALUES (%d, %d, 'exchange_foc_to_gold', -%d, %d, %d)",
        accountId, guid, foc, copper, id))
    local ledger = CharDBQuery(string.format(
        "SELECT id FROM economy_ledger WHERE kind='exchange_foc_to_gold' AND ref_id=%d LIMIT 1", id))
    if not ledger then
        -- El oro ya fue entregado; se reintenta el asiento y se cierra la operación para no duplicar el pago.
        CharDBQuery(string.format(
            "INSERT IGNORE INTO economy_ledger (account_id, character_guid, kind, foc_delta_centi, gold_delta, ref_id) VALUES (%d, %d, 'exchange_foc_to_gold', -%d, %d, %d)",
            accountId, guid, foc, copper, id))
        log("CRÍTICO: venta FOC op #" .. id .. " entregó oro pero el libro mayor no pudo registrarse.")
    end
    completeOperation(id)
    log(string.format("FOC→Oro op #%d: -%s FOC, +%d cobre (cuenta %d)", id, formatFoc(foc), copper, accountId))
end

local function isOnline(guid)
    return findOnlinePlayer(guid) ~= nil
end

local function freeBackpackSlot(guid)
    for slot = 23, 38 do
        local row = CharDBQuery(string.format("SELECT 1 FROM character_inventory WHERE guid=%d AND bag=0 AND slot=%d LIMIT 1", guid, slot))
        if not row then return slot end
    end
    return nil
end

local function itemAtCharacter(guid, itemGuid)
    local row = CharDBQuery(string.format(
        "SELECT CAST(ii.count AS CHAR) AS c, ii.itemEntry, ci.bag, ci.slot FROM character_inventory ci JOIN item_instance ii ON ii.guid=ci.item WHERE ci.guid=%d AND ci.item=%d LIMIT 1",
        guid, itemGuid))
    if not row then return nil end
    local isBag = CharDBQuery(string.format(
        "SELECT 1 FROM character_inventory WHERE guid=%d AND item=%d AND bag=0 AND slot IN (19,20,21,22,63,64,65,66,67,68) LIMIT 1",
        guid, itemGuid))
    return {
        count = math.max(1, math.floor(tonumber(getText(row, 0)) or 1)),
        itemEntry = asInt(getUInt(row, 1)),
        bag = asInt(getUInt(row, 2)),
        slot = asInt(getUInt(row, 3)),
        isBag = isBag ~= nil,
    }
end

local function processVaultDeposit(id, accountId, sourceGuid, itemGuid)
    if isOnline(sourceGuid) then return failOperation(id, "Desconecta el personaje del juego para guardar objetos en el baúl.") end
    local character = characterInfo(sourceGuid)
    if not character then return failOperation(id, "El personaje ya no existe.") end
    if character.accountId ~= accountId then return failOperation(id, "El personaje no pertenece a la cuenta.") end
    local item = itemAtCharacter(sourceGuid, itemGuid)
    if not item then return failOperation(id, "El objeto ya no está en el inventario del personaje.") end
    if item.isBag then return failOperation(id, "No se pueden guardar bolsas equipadas en el baúl.") end
    local settings = CharDBQuery("SELECT CAST(vault_capacity AS CHAR) AS cap FROM economy_settings WHERE id=1 LIMIT 1")
    local capacity = settings and math.floor(tonumber(getText(settings, 0)) or 0) or 0
    local countRow = CharDBQuery(string.format("SELECT COUNT(*) AS c FROM economy_vault_items WHERE account_id=%d", accountId))
    local used = countRow and asInt(getUInt(countRow, 0)) or 0
    if used >= capacity then return failOperation(id, "El baúl está lleno (" .. capacity .. " objetos).") end
    local success, err = pcall(function()
        CharDBQuery(string.format(
            "INSERT INTO economy_vault_items (account_id, item_guid, item_entry, count, stored_by_guid) VALUES (%d, %d, %d, %d, %d)",
            accountId, itemGuid, item.itemEntry, item.count, sourceGuid))
        CharDBQuery(string.format("DELETE FROM character_inventory WHERE guid=%d AND item=%d", sourceGuid, itemGuid))
    end)
    if not success then
        CharDBQuery(string.format("DELETE FROM economy_vault_items WHERE item_guid=%d AND account_id=%d AND stored_by_guid=%d", itemGuid, accountId, sourceGuid))
        return failOperation(id, "No se pudo guardar el objeto en el baúl: " .. tostring(err))
    end
    completeOperation(id)
    log(string.format("Baúl: objeto %d guardado por cuenta %d desde personaje %d", itemGuid, accountId, sourceGuid))
end

local function processVaultWithdraw(id, accountId, targetGuid, itemGuid)
    if isOnline(targetGuid) then return failOperation(id, "Desconecta el personaje del juego para sacar objetos del baúl.") end
    local character = characterInfo(targetGuid)
    if not character then return failOperation(id, "El personaje ya no existe.") end
    if character.accountId ~= accountId then return failOperation(id, "El personaje no pertenece a la cuenta.") end
    local vaultRow = CharDBQuery(string.format("SELECT item_entry FROM economy_vault_items WHERE account_id=%d AND item_guid=%d LIMIT 1", accountId, itemGuid))
    if not vaultRow then return failOperation(id, "El objeto ya no está en el baúl.") end
    local slot = freeBackpackSlot(targetGuid)
    if not slot then return failOperation(id, "La mochila del personaje está llena. Libera una ranura e inténtalo de nuevo.") end
    local success, err = pcall(function()
        CharDBQuery(string.format("INSERT INTO character_inventory (guid, bag, slot, item) VALUES (%d, 0, %d, %d)", targetGuid, slot, itemGuid))
        CharDBQuery(string.format("DELETE FROM economy_vault_items WHERE account_id=%d AND item_guid=%d", accountId, itemGuid))
    end)
    if not success then
        CharDBQuery(string.format("DELETE FROM character_inventory WHERE guid=%d AND item=%d", targetGuid, itemGuid))
        return failOperation(id, "No se pudo entregar el objeto desde el baúl: " .. tostring(err))
    end
    completeOperation(id)
    log(string.format("Baúl: objeto %d retirado por cuenta %d al personaje %d", itemGuid, accountId, targetGuid))
end

local function processItemTransfer(id, accountId, sourceGuid, targetGuid, itemGuid, fee)
    if isOnline(sourceGuid) then return failOperation(id, "Desconecta el personaje emisor para transferir objetos.") end
    if isOnline(targetGuid) then return failOperation(id, "El personaje destinatario debe estar desconectado para recibir el objeto.") end
    local source = characterInfo(sourceGuid)
    if not source or source.accountId ~= accountId then return failOperation(id, "El personaje emisor no pertenece a la cuenta.") end
    local target = characterInfo(targetGuid)
    if not target then return failOperation(id, "El personaje destinatario ya no existe.") end
    local item = itemAtCharacter(sourceGuid, itemGuid)
    if not item then return failOperation(id, "El objeto ya no está en el inventario del personaje emisor.") end
    if item.isBag then return failOperation(id, "No se pueden transferir bolsas equipadas.") end
    local targetSlot = freeBackpackSlot(targetGuid)
    if not targetSlot then return failOperation(id, "La mochila del personaje destinatario está llena.") end
    if source.money < fee then return failOperation(id, "No tienes oro suficiente para pagar la comisión de " .. fee .. " de cobre.") end
    if fee > 0 then
        CharDBQuery(string.format("UPDATE characters SET money = money - %d WHERE guid=%d AND money >= %d", fee, sourceGuid, fee))
        local after = characterMoney(sourceGuid)
        if after == nil or after > source.money - fee then
            return failOperation(id, "No se pudo cobrar la comisión de transferencia.")
        end
    end
    local success, err = pcall(function()
        CharDBQuery(string.format("DELETE FROM character_inventory WHERE guid=%d AND item=%d", sourceGuid, itemGuid))
        CharDBQuery(string.format("INSERT INTO character_inventory (guid, bag, slot, item) VALUES (%d, 0, %d, %d)", targetGuid, targetSlot, itemGuid))
    end)
    if not success then
        CharDBQuery(string.format("DELETE FROM character_inventory WHERE guid=%d AND item=%d", targetGuid, itemGuid))
        CharDBQuery(string.format("INSERT IGNORE INTO character_inventory (guid, bag, slot, item) VALUES (%d, %d, %d, %d)", sourceGuid, item.bag, item.slot, itemGuid))
        if fee > 0 then CharDBQuery(string.format("UPDATE characters SET money = money + %d WHERE guid=%d", fee, sourceGuid)) end
        return failOperation(id, "No se pudo transferir el objeto: " .. tostring(err))
    end
    if fee > 0 then
        CharDBQuery(string.format(
            "INSERT INTO economy_ledger (account_id, character_guid, kind, foc_delta_centi, gold_delta, ref_id) VALUES (%d, %d, 'item_transfer_fee', 0, -%d, %d)",
            accountId, sourceGuid, fee, id))
    end
    completeOperation(id)
    log(string.format("Transferencia: objeto %d de %d a %d (comisión %d cobre)", itemGuid, sourceGuid, targetGuid, fee))
end

local function processGoldSend(id, accountId, sourceGuid, targetGuid, amount, fee)
    local source = characterInfo(sourceGuid)
    if not source or source.accountId ~= accountId then return failOperation(id, "El personaje emisor no pertenece a la cuenta.") end
    local targetRow = CharDBQuery(string.format("SELECT CAST(name AS CHAR) AS name FROM characters WHERE guid=%d LIMIT 1", targetGuid))
    if not targetRow then return failOperation(id, "El personaje destinatario ya no existe.") end
    local total = amount + fee
    if source.money < total then return failOperation(id, "No tienes oro suficiente para enviar " .. amount .. " más " .. fee .. " de comisión.") end
    local player = source.player
    if not deductGold(sourceGuid, player, total) then
        return failOperation(id, "No tienes oro suficiente o no se pudo descontar el oro del personaje.")
    end
    local okMail, mailErr = pcall(SendMail, "Oro enviado desde Forge of Azeroth", "Un jugador te ha enviado oro desde el launcher del reino.", targetGuid, sourceGuid, 41, 0, amount, 0)
    if not okMail then
        local refunded = addGold(sourceGuid, player, total)
        return failOperation(id, refunded
            and ("No se pudo crear el correo del juego; se devolvió el oro. " .. tostring(mailErr))
            or ("No se pudo crear el correo ni devolver el oro; contacta con administración. " .. tostring(mailErr)))
    end
    if fee > 0 then
        CharDBQuery(string.format(
            "INSERT IGNORE INTO economy_ledger (account_id, character_guid, kind, foc_delta_centi, gold_delta, ref_id) VALUES (%d, %d, 'gold_send_fee', 0, -%d, %d)",
            accountId, sourceGuid, fee, id))
        if not CharDBQuery(string.format("SELECT id FROM economy_ledger WHERE kind='gold_send_fee' AND ref_id=%d LIMIT 1", id)) then
            log("CRÍTICO: envío de oro #" .. id .. " entregado sin asiento de comisión.")
        end
    end
    completeOperation(id)
    log(string.format("Envío de oro: %d cobre de %d a %d (comisión %d)", amount, sourceGuid, targetGuid, fee))
end

local function ProcessEconomyOperations()
    local ok, result = pcall(CharDBQuery,
        "SELECT id, account_id, character_guid, target_guid, CAST(item_guid AS CHAR) AS item_text, kind, CAST(amount_foc_centi AS CHAR) AS foc_text, CAST(amount_copper AS CHAR) AS copper_text, CAST(fee_copper AS CHAR) AS fee_text " ..
        "FROM economy_operations WHERE status='pending' ORDER BY id LIMIT " .. BATCH)
    if not ok or not result then return end
    local operations = {}
    repeat
        operations[#operations + 1] = {
            id = getUInt(result, 0),
            accountId = getUInt(result, 1),
            guid = getUInt(result, 2),
            targetGuid = getUInt(result, 3),
            itemGuid = math.floor(tonumber(getText(result, 4)) or 0),
            kind = getText(result, 5),
            foc = math.floor(tonumber(getText(result, 6)) or 0),
            copper = math.floor(tonumber(getText(result, 7)) or 0),
            fee = math.floor(tonumber(getText(result, 8)) or 0),
        }
    until not result:NextRow()
    for _, op in ipairs(operations) do
        if claimOperation(op.id) then
            local success, err = pcall(function()
                if op.kind == "exchange_gold_to_foc" then
                    processGoldToFoc(op.id, op.accountId, op.guid, op.copper, op.foc)
                elseif op.kind == "exchange_foc_to_gold" then
                    processFocToGold(op.id, op.accountId, op.guid, op.copper, op.foc)
                elseif op.kind == "vault_deposit" then
                    processVaultDeposit(op.id, op.accountId, op.guid, op.itemGuid)
                elseif op.kind == "vault_withdraw" then
                    processVaultWithdraw(op.id, op.accountId, op.targetGuid, op.itemGuid)
                elseif op.kind == "item_transfer" then
                    processItemTransfer(op.id, op.accountId, op.guid, op.targetGuid, op.itemGuid, op.fee)
                elseif op.kind == "gold_send" then
                    processGoldSend(op.id, op.accountId, op.guid, op.targetGuid, op.copper, op.fee)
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
end

log("Puente de economía FOC cargado; sondeo cada " .. POLL_MS .. " ms.")
CreateLuaEvent(ProcessEconomyOperations, POLL_MS, 0)
