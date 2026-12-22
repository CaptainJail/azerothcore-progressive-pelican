-- TiendaMonturas: servidor de la tienda de monturas.
-- Carga 00_tienda_monturas_datos.lua, valida compras y sincroniza el addon
-- mediante mensajes addon (prefijo TMSHOP) por el canal de susurro.
--
-- Los precios se leen de /home/container/etc/tienda_monturas.conf. Las compras
-- se pagan solo con oro del personaje y quedan registradas en
-- acore_characters.shop_mount_purchases.

local PREFIX = "TMSHOP"
local CONFIG_PATH = "/home/container/etc/tienda_monturas.conf"
local DATA_PATH = "/home/container/lua_scripts/00_tienda_monturas_datos.lua"
local RARITY_ORDER = { "comun", "poco_comun", "raro", "epico", "legendario" }
local MAX_PRICE_COPPER = 2000000000

if not TM_DATA then
    local ok, err = pcall(dofile, DATA_PATH)
    if not ok then
        error("TiendaMonturas: no se pudo cargar la tabla de monturas: " .. tostring(err))
    end
end

local mounts = (TM_DATA and TM_DATA.mounts) or {}
local bySpell = {}
for i, m in ipairs(mounts) do
    bySpell[m.spell] = { index = i, data = m }
end

local cfg = { prices = {}, overrides = {}, discountPercent = 0 }
for _, rarity in ipairs(RARITY_ORDER) do
    cfg.prices[rarity] = (TM_DATA.defaultPrices and TM_DATA.defaultPrices[rarity]) or 0
end

local lastSync = {}
local lastBuy = {}
local previewDisplayBySpell = {}

local function log(msg)
    print("[TiendaMonturas] " .. tostring(msg))
end

local function trim(s)
    return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

local function goldToCopper(text)
    local normalized = (text or ""):gsub(",", ".")
    local value = tonumber(normalized)
    if not value or value < 0 then return nil end
    local copper = math.floor(value * 10000 + 0.5)
    if copper > MAX_PRICE_COPPER then return nil end
    return copper
end

local function LoadConfig()
    cfg.prices = {}
    cfg.overrides = {}
    cfg.discountPercent = 0
    for _, rarity in ipairs(RARITY_ORDER) do
        cfg.prices[rarity] = (TM_DATA.defaultPrices and TM_DATA.defaultPrices[rarity]) or 0
    end

    local file = io.open(CONFIG_PATH, "r")
    if not file then
        log("No existe " .. CONFIG_PATH .. "; se usan los precios por defecto.")
        return
    end

    local section = ""
    for raw in file:lines() do
        local line = raw:gsub("^\239\187\191", "")
        line = trim(line)
        if line ~= "" and line:sub(1, 1) ~= "#" and line:sub(1, 1) ~= ";" then
            if line:match("^%[.*%]$") then
                section = line:sub(2, -2):lower():gsub("%s", "")
            else
                local key, value = line:match("^([^=]+)=(.*)$")
                if key and value then
                    key = trim(key):lower()
                    value = trim(value)
                    if section == "precios" then
                        local copper = goldToCopper(value)
                        if copper then
                            cfg.prices[key] = copper
                        else
                            log("Precio inválido para " .. key .. ": " .. value)
                        end
                    elseif section:sub(1, 8) == "montura." then
                        local spell = tonumber(section:sub(9))
                        if spell and key == "precio" then
                            local copper = goldToCopper(value)
                            if copper and bySpell[spell] then
                                cfg.overrides[spell] = copper
                            else
                                log("Sobrescritura inválida para la montura " .. tostring(spell))
                            end
                        end
                    elseif section == "descuento" then
                        if key == "porcentaje" then
                            local pct = tonumber(value)
                            if pct and pct >= 0 and pct <= 100 then
                                cfg.discountPercent = math.floor(pct + 0.5)
                            else
                                log("Descuento inválido (0-100): " .. value)
                            end
                        end
                    end
                end
            end
        end
    end
    file:close()

    local count = 0
    for _ in pairs(cfg.overrides) do count = count + 1 end
    log(string.format("Config cargada: %d monturas, %d precios por rareza, %d sobrescrituras, descuento global %d%%",
        #mounts, #RARITY_ORDER, count, cfg.discountPercent))
end

local function BasePriceFor(m)
    return cfg.overrides[m.spell] or cfg.prices[m.rarity] or 0
end

local function PriceFor(m)
    local base = BasePriceFor(m)
    if cfg.discountPercent <= 0 then return base end
    return math.max(0, math.floor(base * (100 - cfg.discountPercent) / 100 + 0.5))
end

local function EnsureTables()
    CharDBExecute("CREATE TABLE IF NOT EXISTS `shop_mount_unlocks` (" ..
        "`guid` INT UNSIGNED NOT NULL, `unlock_key` VARCHAR(64) NOT NULL, " ..
        "`unlocked_at` INT UNSIGNED NOT NULL DEFAULT 0, `source` VARCHAR(64) NOT NULL DEFAULT '', " ..
        "PRIMARY KEY (`guid`, `unlock_key`)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4")
    CharDBExecute("CREATE TABLE IF NOT EXISTS `shop_mount_purchases` (" ..
        "`id` INT UNSIGNED NOT NULL AUTO_INCREMENT, `guid` INT UNSIGNED NOT NULL, " ..
        "`spell` INT UNSIGNED NOT NULL, `price` INT UNSIGNED NOT NULL, " ..
        "`purchased_at` INT UNSIGNED NOT NULL, PRIMARY KEY (`id`), KEY `idx_guid` (`guid`)) " ..
        "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4")
end

local function LoadPreviewDisplayIds()
    previewDisplayBySpell = {}
    local found = 0
    for _, m in ipairs(mounts) do
        if m.preview and m.preview > 0 then
            local ok, result = pcall(WorldDBQuery, string.format(
                "SELECT `CreatureDisplayID` FROM `creature_template_model` " ..
                "WHERE `CreatureID` = %d ORDER BY `Idx` LIMIT 1", m.preview))
            if ok and result then
                local okValue, displayId = pcall(result.GetUInt32, result, 0)
                if okValue and displayId and displayId > 0 then
                    previewDisplayBySpell[m.spell] = displayId
                    found = found + 1
                end
            end
        end
    end
    log(string.format("Vista previa: %d de %d monturas con display ID resuelto desde creature_template",
        found, #mounts))
end

local function QueryExists(sql)
    local ok, result = pcall(CharDBQuery, sql)
    return ok and result ~= nil
end

local function HasAchievement(guid, achievementId)
    return QueryExists(string.format(
        "SELECT 1 FROM `character_achievement` WHERE `guid` = %d AND `achievement` = %d LIMIT 1",
        guid, achievementId))
end

local function HasAnyAchievement(guid, ids)
    for _, id in ipairs(ids or {}) do
        if HasAchievement(guid, id) then return true end
    end
    return false
end

local function HasHardcoreFinished(guid)
    return QueryExists(string.format(
        "SELECT 1 FROM `mod_challenges_character` WHERE `guid` = %d AND `challenge` = 1 AND `state` = 2 LIMIT 1",
        guid))
end

local function HasEventUnlock(guid, key)
    if not key or key == "" then return false end
    local escaped = tostring(key):gsub("'", "''")
    return QueryExists(string.format(
        "SELECT 1 FROM `shop_mount_unlocks` WHERE `guid` = %d AND `unlock_key` = '%s' LIMIT 1",
        guid, escaped))
end

local function RequirementSatisfied(player, m)
    local guid = player:GetGUIDLow()
    if m.reqKind == "achievement" then
        return HasAnyAchievement(guid, m.reqIds)
    elseif m.reqKind == "hardcore" then
        return HasHardcoreFinished(guid)
    elseif m.reqKind == "event" then
        return HasEventUnlock(guid, m.reqKey)
    end
    return true
end

local function RequirementText(m)
    if m.reqKind == "hardcore" then
        return "Exclusivo de Hardcore: completa el desafío y finalízalo con vida."
    elseif m.reqKind == "achievement" then
        return "Requiere un logro que aún no has completado."
    elseif m.reqKind == "event" then
        return "Requiere completar un evento que aún no has desbloqueado."
    end
    return ""
end

local function HasMask(mask, id)
    if not mask or id <= 0 or id > 32 then return false end
    return math.floor(mask / (2 ^ (id - 1))) % 2 == 1
end

local function BaseEligible(player, m)
    if player:GetLevel() < (m.level or 0) then return false end
    if (player:GetSkillValue(762) or 0) < (m.riding or 0) then return false end
    if not HasMask(m.raceMask, player:GetRace()) then return false end
    if not HasMask(m.classMask, player:GetClass()) then return false end
    if (m.profSkill or 0) > 0 then
        if (player:GetSkillValue(m.profSkill) or 0) < (m.profRank or 0) then
            return false
        end
    end
    return true
end

local function StateFor(player, m)
    if player:HasSpell(m.spell) then return 1 end
    if not BaseEligible(player, m) then return 3 end
    if not RequirementSatisfied(player, m) then return 2 end
    return 0
end

local function Send(player, channel, payload)
    if not player or not channel then return end
    player:SendAddonMessage(PREFIX, payload, channel, player)
end

local function SendSync(player, channel)
    local function send(payload) Send(player, channel, payload) end
    send("SYNC_BEGIN:" .. #mounts .. ":" .. tostring(TM_DATA.version))

    local tierParts = {}
    for _, rarity in ipairs(RARITY_ORDER) do
        tierParts[#tierParts + 1] = rarity .. "=" .. tostring(cfg.prices[rarity] or 0)
    end
    send("TIERS:" .. table.concat(tierParts, ","))
    send("DISCOUNT:" .. tostring(cfg.discountPercent))

    local overrides = {}
    for i, m in ipairs(mounts) do
        local price = cfg.overrides[m.spell]
        if price then overrides[#overrides + 1] = m.spell .. ":" .. price .. ";" end
    end
    local overrideText = table.concat(overrides)
    if overrideText == "" then
        send("OVR:")
    else
        for start = 1, #overrideText, 180 do
            send("OVR:" .. overrideText:sub(start, start + 179))
        end
    end

    local displayParts = {}
    for _, m in ipairs(mounts) do
        local displayId = previewDisplayBySpell[m.spell]
        if displayId then displayParts[#displayParts + 1] = m.spell .. ":" .. displayId .. ";" end
    end
    local displayText = table.concat(displayParts)
    if displayText ~= "" then
        for start = 1, #displayText, 180 do
            send("DISPLAY:" .. displayText:sub(start, start + 179))
        end
    end

    local stateParts = {}
    for i, m in ipairs(mounts) do
        stateParts[i] = tostring(StateFor(player, m))
    end
    local stateText = table.concat(stateParts)
    for start = 1, #stateText, 180 do
        send(string.format("STATE:%d:%s", start, stateText:sub(start, start + 179)))
    end
    send("SYNC_END:" .. #mounts)
end

local function Buy(player, channel, spell)
    local function fail(message)
        Send(player, channel, string.format("BUY_ERR:%d:%s", spell, message))
    end

    local entry = bySpell[spell]
    if not entry then return fail("Montura desconocida.") end
    local m = entry.data

    if player:HasSpell(spell) then return fail("Ya conoces esta montura.") end
    if not BaseEligible(player, m) then
        return fail("No cumples los requisitos de nivel, jinete, raza/clase o profesión.")
    end
    if not RequirementSatisfied(player, m) then
        return fail(RequirementText(m))
    end

    local price = PriceFor(m)
    if price < 0 or price > MAX_PRICE_COPPER then
        return fail("La configuración de precio de esta montura no es válida.")
    end
    local money = player:GetCoinage()
    if money < price then return fail("No tienes oro suficiente.") end

    player:LearnSpell(spell)
    if not player:HasSpell(spell) then
        return fail("El servidor no pudo enseñarte la montura. No se ha cobrado oro.")
    end

    player:ModifyMoney(-price)
    CharDBExecute(string.format(
        "INSERT INTO `shop_mount_purchases` (`guid`, `spell`, `price`, `purchased_at`) VALUES (%d, %d, %d, %d)",
        player:GetGUIDLow(), spell, price, os.time()))

    Send(player, channel, string.format("BUY_OK:%d:%d", spell, price))
    log(string.format("Compra: %s (%d) compró %s (spell %d) por %d de cobre",
        player:GetName(), player:GetGUIDLow(), m.name, spell, price))
end

local function OnAddonMessage(event, sender, channel, prefix, message, target)
    if prefix ~= PREFIX then return end
    local player = sender
    if not player then return false end
    if target and target.GetGUIDLow and target:GetGUIDLow() ~= player:GetGUIDLow() then
        return false
    end
    if type(message) ~= "string" then return false end

    local guid = player:GetGUIDLow()
    local now = os.time()

    if message == "HELLO" then
        if lastSync[guid] and now - lastSync[guid] < 1 then return false end
        lastSync[guid] = now
        SendSync(player, channel)
    elseif message:sub(1, 4) == "BUY:" then
        local spell = tonumber(message:sub(5))
        if spell then
            if lastBuy[guid] and now - lastBuy[guid] < 1 then
                Send(player, channel, string.format("BUY_ERR:%d:Espera un segundo antes de volver a comprar.", spell))
            else
                lastBuy[guid] = now
                Buy(player, channel, spell)
            end
        end
    end
    return false
end

local function OnConfigLoad(event, reload)
    LoadConfig()
end

LoadConfig()
EnsureTables()
LoadPreviewDisplayIds()
RegisterServerEvent(30, OnAddonMessage)
RegisterServerEvent(9, OnConfigLoad)

local gated = 0
for _, m in ipairs(mounts) do
    if m.reqKind == "achievement" or m.reqKind == "hardcore" then gated = gated + 1 end
end
log(string.format("TiendaMonturas cargada: %d monturas, %d con requisito; protocolo %s",
    #mounts, gated, tostring(TM_DATA.version)))
