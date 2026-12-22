-- TiendaMonturas: ventana de la tienda de monturas para WoW 3.3.5a.
-- Se abre desde el botón "Tienda" del menú Escape, con /tienda o con /shop.
-- El addon solo muestra la interfaz y solicita compras; el servidor decide
-- precios, requisitos, oro y entrega.

local PREFIX = "TMSHOP"
local ROW_HEIGHT = 28
local ADDON_VERSION = "1.1.3"
-- Los clientes con API moderna (BackdropTemplate) no dibujan SetBackdrop en
-- marcos creados sin esa plantilla; WotLK 3.3.5a clásico no la tiene.
local MODERN_BACKDROP = (BackdropTemplateMixin ~= nil) or (C_AddOns ~= nil)
local MODERN_MODEL_API = MODERN_BACKDROP

local function CreateBackdropFrame(name, parent)
    local ok, created = pcall(CreateFrame, "Frame", name, parent, "BackdropTemplate")
    if ok and created then return created end
    return CreateFrame("Frame", name, parent)
end

local function AddThinBorder(parent, r, g, b, a)
    local function edge(layer)
        local texture = parent:CreateTexture(nil, layer or "BORDER")
        texture:SetTexture("Interface\\ChatFrame\\ChatFrameBackground")
        texture:SetVertexColor(r, g, b, a or 1)
        return texture
    end
    local top = edge()
    top:SetPoint("TOPLEFT", parent, "TOPLEFT", 1, -1)
    top:SetPoint("TOPRIGHT", parent, "TOPRIGHT", -1, -1)
    top:SetHeight(1)
    local bottom = edge()
    bottom:SetPoint("BOTTOMLEFT", parent, "BOTTOMLEFT", 1, 1)
    bottom:SetPoint("BOTTOMRIGHT", parent, "BOTTOMRIGHT", -1, 1)
    bottom:SetHeight(1)
    local left = edge()
    left:SetPoint("TOPLEFT", parent, "TOPLEFT", 1, -1)
    left:SetPoint("BOTTOMLEFT", parent, "BOTTOMLEFT", 1, 1)
    left:SetWidth(1)
    local right = edge()
    right:SetPoint("TOPRIGHT", parent, "TOPRIGHT", -1, -1)
    right:SetPoint("BOTTOMRIGHT", parent, "BOTTOMRIGHT", -1, 1)
    right:SetWidth(1)
end

local RARITY_ORDER = { "comun", "poco_comun", "raro", "epico", "legendario" }
local RARITY_NAMES = {
    comun = "Común",
    poco_comun = "Poco común",
    raro = "Raro",
    epico = "Épico",
    legendario = "Legendario",
}
local RARITY_COLORS = {
    comun = { 0.85, 0.85, 0.85 },
    poco_comun = { 0.12, 1.00, 0.12 },
    raro = { 0.30, 0.55, 1.00 },
    epico = { 0.70, 0.35, 1.00 },
    legendario = { 1.00, 0.50, 0.00 },
}
local RARITY_FILTERS = { "all", "comun", "poco_comun", "raro", "epico", "legendario" }
local TYPE_FILTERS = { "all", "ground", "flying", "profession" }
local FILTER_LABELS = {
    state = {
        all = "Todas las monturas",
        buyable = "Solo comprables",
        unlocked = "Comprables y aprendidas",
        favorites = "Favoritas",
    },
    rarity = { all = "Todas", comun = "Común", poco_comun = "Poco común", raro = "Raro", epico = "Épico", legendario = "Legendario" },
    type = { all = "Todos", ground = "Terrestres", flying = "Voladores", profession = "Profesión" },
}

local DEFAULTS = TM_DEFAULT_PRICES or {}
local CATALOG = TM_CATALOG or {}
local tierPrices = {}
for k, v in pairs(DEFAULTS) do tierPrices[k] = v end
local FAVORITES = TiendaMonturasFavoritos or {}
TiendaMonturasFavoritos = FAVORITES

local stateString = nil
local overrides = {}
local discountPercent = 0
local displayIds = {}
local syncPending = nil
local pendingBuy = nil
local pendingBuySince = 0
local lastSyncRequest = 0
local awaitingSync = false
local filterMode = "all"
local rarityFilter = "all"
local typeFilter = "all"
local selectedIndex = nil
local lastPreviewError = nil
local previewVerifyAt = 0
local previewRefreshUntil = 0

local frame, searchBox, filterButton, rarityButton, typeButton, scrollFrame, scrollContent
local listCountLabel
local previewFrame, previewModel, previewFallback
local searchHint
local detailsFrame, detailsName, detailsRarity, detailsMeta, detailsPrice
local detailsReqTitle, detailsReqText, detailsStatus, buyButton
local refreshButton, favButton
local previewHint
-- El port Android de WoW 3.3.5a dibuja en PlayerModel modelos de unidades,
-- pero implementa SetCreature/SetDisplayInfo como funciones vacías.
local ANDROID_MODEL_PORT = (type(__AndroidModelSetUnit) == "function")
    or (type(__AndroidModelSetRotation) == "function")
    or (type(__AndroidPortraitRequest) == "function")
local rows = {}
local visibleIndices = {}
local UpdateVisibleList, UpdateDetails, SelectMount, UpdateFilterButton, UpdateRarityFilterButton, UpdateTypeFilterButton

-- ---------------------------------------------------------------------------
-- Utilidades
-- ---------------------------------------------------------------------------

local function trim(s)
    return (s:gsub("^%s+", ""):gsub("%s+$", ""))
end

local function getEntryName(m)
    local spellName = GetSpellInfo and GetSpellInfo(m.spell)
    if spellName and spellName ~= "" then return spellName end
    return m.name or ("Montura " .. tostring(m.spell))
end

local function getSpellTexture(m)
    if GetSpellInfo then
        local _, _, icon = GetSpellInfo(m.spell)
        if icon and icon ~= "" then return icon end
    end
    return "Interface\\Icons\\Ability_Mount_RidingHorse"
end

local function RarityText(rarity)
    return RARITY_NAMES[rarity] or "Común"
end

local function RarityColor(rarity)
    local c = RARITY_COLORS[rarity] or RARITY_COLORS.comun
    return c[1], c[2], c[3]
end

local function MoneyString(copper)
    if not copper then return "0" end
    if GetCoinTextureString then return GetCoinTextureString(copper) end
    local gold = math.floor(copper / 10000)
    local silver = math.floor((copper % 10000) / 100)
    local copperOnly = copper % 100
    local parts = {}
    if gold > 0 then parts[#parts + 1] = gold .. "|cffffd700oro|r" end
    if silver > 0 then parts[#parts + 1] = silver .. "|cffc7c7cfsilver|r" end
    if copperOnly > 0 or #parts == 0 then parts[#parts + 1] = copperOnly .. "|cffeda55fcobre|r" end
    return table.concat(parts, " ")
end

local function GetBasePrice(m)
    if overrides[m.spell] ~= nil then return overrides[m.spell] end
    if tierPrices[m.rarity] ~= nil then return tierPrices[m.rarity] end
    if DEFAULTS[m.rarity] ~= nil then return DEFAULTS[m.rarity] end
    return 0
end

local function GetPrice(m)
    local base = GetBasePrice(m)
    if discountPercent <= 0 then return base end
    return math.max(0, math.floor(base * (100 - discountPercent) / 100 + 0.5))
end

local function GetState(index)
    if not stateString then return nil end
    local char = stateString:sub(index, index)
    return tonumber(char)
end

local function IsLockedState(state)
    return state == 2 or state == 3
end

local function AchievementName(id)
    if GetAchievementInfo then
        local ok, first, second = pcall(GetAchievementInfo, id)
        if ok then
            -- WoW 3.3.5a devuelve id, nombre, ...; otras variantes devuelven nombre primero.
            if type(second) == "string" and second ~= "" then return second end
            if type(first) == "string" and first ~= "" then return first end
        end
    end
    return nil
end

local function RequirementText(m)
    if m.reqKind == "hardcore" then
        return m.reqLabel or "Completa el desafío Hardcore y finalízalo con vida."
    elseif m.reqKind == "achievement" then
        local names = {}
        for _, id in ipairs(m.reqIds or {}) do
            names[#names + 1] = '"' .. (AchievementName(id) or m.reqLabel or ("Logro " .. tostring(id))) .. '"'
        end
        if #names == 1 then
            return "Completa el logro: " .. names[1] .. "."
        elseif #names > 1 then
            return "Completa uno de estos logros: " .. table.concat(names, " o ") .. "."
        end
        return "Completa el logro: " .. (m.reqLabel or "?") .. "."
    elseif m.reqKind == "event" then
        return m.reqLabel or "Completa el evento requerido."
    end
    return "Sin requisito de logro."
end

local function BaseRequirementText(m)
    local parts = {}
    if (m.level or 0) > 0 then parts[#parts + 1] = "nivel " .. tostring(m.level) end
    if (m.riding or 0) > 0 then parts[#parts + 1] = "jinete " .. tostring(m.riding) end
    if (m.profSkill or 0) > 0 then
        local skillName = "profesión " .. tostring(m.profSkill)
        if GetSpellInfo then
            local name = GetSpellInfo(m.profSkill)
            if name and name ~= "" then skillName = name end
        end
        parts[#parts + 1] = skillName .. " " .. tostring(m.profRank or 0)
    end
    if #parts == 0 then
        return "No disponible para tu raza o clase."
    end
    return "No cumples los requisitos base: " .. table.concat(parts, ", ") ..
        ". Si ya los cumples, revisa la restricción de raza/clase."
end

-- ---------------------------------------------------------------------------
-- Comunicación con el servidor
-- ---------------------------------------------------------------------------

local function SendAddon(message)
    if SendAddonMessage then
        SendAddonMessage(PREFIX, message, "WHISPER", UnitName("player"))
    end
end

local function RequestSync(force)
    local now = GetTime and GetTime() or 0
    if not force and now - lastSyncRequest < 1.5 then return end
    lastSyncRequest = now
    awaitingSync = true
    SendAddon("HELLO")
end

local function OnServerMessage(message)
    if type(message) ~= "string" then return end
    local pos = message:find(":")
    local cmd, rest
    if pos then
        cmd = message:sub(1, pos - 1)
        rest = message:sub(pos + 1)
    else
        cmd = message
        rest = ""
    end

    if cmd == "SYNC_BEGIN" then
        local count, version = rest:match("^(%d+):(.+)$")
        if count then
            syncPending = { count = tonumber(count), version = version, parts = {}, overrideText = "", displayText = "", tiers = {}, discount = 0 }
        end
    elseif cmd == "TIERS" and syncPending then
        for key, value in rest:gmatch("([%w_]+)=(%d+)") do
            syncPending.tiers[key] = tonumber(value)
        end
    elseif cmd == "DISCOUNT" and syncPending then
        local pct = tonumber(rest)
        if pct and pct >= 0 and pct <= 100 then syncPending.discount = math.floor(pct + 0.5) end
    elseif cmd == "OVR" and syncPending then
        syncPending.overrideText = syncPending.overrideText .. rest
    elseif cmd == "DISPLAY" and syncPending then
        syncPending.displayText = syncPending.displayText .. rest
    elseif cmd == "STATE" and syncPending then
        local startIndex, digits = rest:match("^(%d+):(%d+)$")
        if startIndex then syncPending.parts[tonumber(startIndex)] = digits end
    elseif cmd == "SYNC_END" and syncPending then
        local count = tonumber(rest) or syncPending.count
        local chunks = {}
        local cursor = 1
        while cursor <= count do
            local part = syncPending.parts[cursor]
            if not part then break end
            chunks[#chunks + 1] = part
            cursor = cursor + #part
        end
        local complete = table.concat(chunks)
        if #complete == count then
            for key, value in pairs(syncPending.tiers) do
                if value and value >= 0 then tierPrices[key] = value end
            end
            overrides = {}
            for spell, price in syncPending.overrideText:gmatch("(%d+):(%d+);") do
                overrides[tonumber(spell)] = tonumber(price)
            end
            local newDisplayIds = {}
            for spell, displayId in syncPending.displayText:gmatch("(%d+):(%d+);") do
                newDisplayIds[tonumber(spell)] = tonumber(displayId)
            end
            displayIds = newDisplayIds
            discountPercent = syncPending.discount or 0
            stateString = complete
            syncPending = nil
            awaitingSync = false
            if frame and frame:IsShown() then
                if UpdateVisibleList then UpdateVisibleList() end
                if selectedIndex and UpdateDetails then UpdateDetails() end
            end
        else
            syncPending = nil
            awaitingSync = true
            if detailsStatus then
                detailsStatus:SetText("|cffff4040No se pudo completar la sincronización con el servidor.|r")
            end
        end
    elseif cmd == "BUY_OK" then
        local spellText, priceText = rest:match("^(%d+):(%d+)$")
        local spell = tonumber(spellText)
        pendingBuy = nil
        if spell and stateString then
            for index, m in ipairs(CATALOG) do
                if m.spell == spell then
                    stateString = stateString:sub(1, index - 1) .. "1" .. stateString:sub(index + 1)
                    DEFAULT_CHAT_FRAME:AddMessage("|cff00ff00Tienda:|r Has aprendido " .. getEntryName(m) .. ".")
                    break
                end
            end
        end
        if frame and frame:IsShown() then
            UpdateVisibleList()
            if selectedIndex then UpdateDetails() end
        end
    elseif cmd == "BUY_ERR" then
        local spellText, reason = rest:match("^(%d+):(.+)$")
        pendingBuy = nil
        if not reason then reason = "No se pudo completar la compra." end
        if frame and frame:IsShown() then
            if selectedIndex then UpdateDetails() end
            if detailsStatus then detailsStatus:SetText("|cffff4040" .. reason .. "|r") end
        end
        DEFAULT_CHAT_FRAME:AddMessage("|cffff4040Tienda:|r " .. reason)
    end
end

local events = CreateFrame("Frame")
events:RegisterEvent("CHAT_MSG_ADDON")
events:RegisterEvent("PLAYER_ENTERING_WORLD")
events:RegisterEvent("PLAYER_MONEY")
events:SetScript("OnEvent", function(_, event, prefix, msg, channel, sender)
    if event == "CHAT_MSG_ADDON" then
        if prefix == PREFIX and sender == UnitName("player") then
            OnServerMessage(msg)
        end
    elseif event == "PLAYER_ENTERING_WORLD" then
        RequestSync(true)
    elseif event == "PLAYER_MONEY" then
        if frame and frame:IsShown() and selectedIndex then UpdateDetails() end
    end
end)

if RegisterAddonMessagePrefix then
    pcall(RegisterAddonMessagePrefix, PREFIX)
end

-- ---------------------------------------------------------------------------
-- Interfaz
-- ---------------------------------------------------------------------------

UpdateFilterButton = function()
    if not filterButton then return end
    filterButton:SetText(FILTER_LABELS.state[filterMode] or FILTER_LABELS.state.all)
end

UpdateRarityFilterButton = function()
    if not rarityButton then return end
    rarityButton:SetText("Rar: " .. (FILTER_LABELS.rarity[rarityFilter] or FILTER_LABELS.rarity.all))
end

UpdateTypeFilterButton = function()
    if not typeButton then return end
    typeButton:SetText("Tipo: " .. (FILTER_LABELS.type[typeFilter] or FILTER_LABELS.type.all))
end

local function CycleFilter()
    if filterMode == "all" then filterMode = "buyable"
    elseif filterMode == "buyable" then filterMode = "unlocked"
    elseif filterMode == "unlocked" then filterMode = "favorites"
    else filterMode = "all" end
    UpdateFilterButton()
    UpdateVisibleList()
end

local function CycleRarityFilter()
    for i, value in ipairs(RARITY_FILTERS) do
        if value == rarityFilter then
            rarityFilter = RARITY_FILTERS[(i % #RARITY_FILTERS) + 1]
            break
        end
    end
    UpdateRarityFilterButton()
    UpdateVisibleList()
end

local function CycleTypeFilter()
    for i, value in ipairs(TYPE_FILTERS) do
        if value == typeFilter then
            typeFilter = TYPE_FILTERS[(i % #TYPE_FILTERS) + 1]
            break
        end
    end
    UpdateTypeFilterButton()
    UpdateVisibleList()
end

local function UpdateRow(row, index)
    local m = CATALOG[index]
    local state = GetState(index)
    row.spell = m.spell
    row.icon:SetTexture(getSpellTexture(m))
    row.name:SetText(getEntryName(m))
    local r, g, b = RarityColor(m.rarity)
    if state == 1 then
        row.name:SetTextColor(0.55, 0.55, 0.55)
    elseif state == 2 or state == 3 then
        row.name:SetTextColor(0.60, 0.45, 0.45)
    else
        row.name:SetTextColor(r, g, b)
    end
    if row.lock then
        if IsLockedState(state) then row.lock:Show() else row.lock:Hide() end
    end
    if row.owned then
        if state == 1 then row.owned:Show() else row.owned:Hide() end
    end
end

UpdateVisibleList = function()
    if not frame or not scrollContent then return end
    local query = ""
    if searchBox and searchBox.GetText then query = string.lower(searchBox:GetText() or "") end
    local shown = {}
    for index, m in ipairs(CATALOG) do
        local state = GetState(index)
        local name = string.lower(getEntryName(m))
        if query == "" or string.find(name, query, 1, true) or string.find(tostring(m.spell), query, 1, true) then
            local pass = true
            if filterMode == "buyable" then pass = state == 0
            elseif filterMode == "unlocked" then pass = state == 0 or state == 1
            elseif filterMode == "favorites" then pass = FAVORITES[m.spell] == true end
            if pass and rarityFilter ~= "all" then pass = m.rarity == rarityFilter end
            if pass and typeFilter ~= "all" then
                if typeFilter == "flying" then pass = (m.riding or 0) >= 225
                elseif typeFilter == "ground" then pass = (m.riding or 0) < 225
                elseif typeFilter == "profession" then pass = (m.profSkill or 0) > 0
                end
            end
            if pass then shown[#shown + 1] = index end
        end
    end
    visibleIndices = shown
    if listCountLabel then listCountLabel:SetText(string.format("%d de %d", #shown, #CATALOG)) end
    for rowIndex, row in ipairs(rows) do
        local index = shown[rowIndex]
        if index then
            row:Show()
            row:ClearAllPoints()
            row:SetPoint("TOPLEFT", scrollContent, "TOPLEFT", 0, -((rowIndex - 1) * ROW_HEIGHT) - 2)
            UpdateRow(row, index)
        else
            row:Hide()
        end
    end
    scrollContent:SetHeight(math.max(#shown * ROW_HEIGHT, 1))
    if scrollFrame then
        if scrollFrame.UpdateScrollChildRect then scrollFrame:UpdateScrollChildRect() end
        scrollFrame:SetVerticalScroll(0)
    end
end

local function ShowPreviewFallback(m, hintText, errorText)
    previewVerifyAt = 0
    previewRefreshUntil = 0
    if previewModel then previewModel:Hide() end
    if previewFallback then
        if m then previewFallback:SetTexture(getSpellTexture(m)) end
        previewFallback:Show()
    end
    if previewHint then previewHint:SetText(hintText or "Vista 3D no disponible; se muestra el icono") end
    if errorText and tostring(errorText) ~= "nil" then
        lastPreviewError = tostring(errorText)
        if DEFAULT_CHAT_FRAME then
            DEFAULT_CHAT_FRAME:AddMessage("|cffff4040Tienda:|r Vista previa 3D: " .. lastPreviewError)
        end
    end
end

local function SetPreview(m)
    if not previewFrame then return end
    if not m or not m.preview or m.preview == 0 then
        ShowPreviewFallback(m, "Esta montura no tiene modelo 3D disponible.")
        return
    end
    if ANDROID_MODEL_PORT then
        ShowPreviewFallback(m, "Modelo 3D no disponible en este cliente; se muestra el icono.")
        return
    end
    local ok, previewError = false, nil
    if previewModel then
        previewModel:Show()
        if previewFallback then previewFallback:Hide() end
        ok, previewError = pcall(function()
            previewModel:ClearModel()
            previewModel:SetCreature(m.preview)
            previewModel:SetFacing(0)
            previewModel:SetModelScale(1)
            previewModel:SetPosition(0, 0, 0)
        end)
    end
    if ok then
        if not previewModel:IsShown() then previewModel:Show() end
        previewFallback:Hide()
        lastPreviewError = nil
        -- Luz/cámara se aplican por separado: si el cliente no soporta una de
        -- ellas nunca invalidan el SetCreature principal.
        if not MODERN_MODEL_API and previewModel.SetLight then
            pcall(previewModel.SetLight, previewModel, 1, 0, 0, -0.707, -0.707, 0.7, 1.0, 1.0, 1.0, 0.8, 1.0, 1.0, 0.8)
        end
        if previewModel.SetAlpha then pcall(previewModel.SetAlpha, previewModel, 1) end
        local displayId = displayIds[m.spell]
        if displayId and previewModel.SetDisplayInfo then
            pcall(function()
                previewModel:SetDisplayInfo(displayId)
                previewModel:SetFacing(0)
                previewModel:SetModelScale(1)
                previewModel:SetPosition(0, 0, 0)
            end)
        end
        if previewModel.SetPortraitZoom then pcall(previewModel.SetPortraitZoom, previewModel, 0) end
        local now = GetTime and GetTime() or 0
        previewVerifyAt = now + 2.5
        previewRefreshUntil = MODERN_MODEL_API and 0 or (now + 2.5)
        if previewHint then previewHint:SetText("Vista previa 3D") end
    else
        ShowPreviewFallback(m, nil, previewError)
    end
end

UpdateDetails = function()
    if not detailsFrame or not selectedIndex then return end
    local m = CATALOG[selectedIndex]
    if not m then return end

    local name = getEntryName(m)
    detailsName:SetText(name)
    local r, g, b = RarityColor(m.rarity)
    detailsRarity:SetText(RarityText(m.rarity))
    detailsRarity:SetTextColor(r, g, b)

    local metaParts = {}
    if m.level and m.level > 0 then metaParts[#metaParts + 1] = "Nivel " .. m.level end
    if m.riding and m.riding > 0 then metaParts[#metaParts + 1] = "Jinete " .. m.riding end
    if m.riding and m.riding >= 225 then metaParts[#metaParts + 1] = "Volador" else metaParts[#metaParts + 1] = "Terrestre" end
    if m.profSkill and m.profSkill > 0 then metaParts[#metaParts + 1] = "Profesión " .. m.profSkill .. "/" .. (m.profRank or 0) end
    detailsMeta:SetText(table.concat(metaParts, "  •  "))

    local effectivePrice = GetPrice(m)
    local basePrice = GetBasePrice(m)
    if discountPercent > 0 and effectivePrice < basePrice then
        detailsPrice:SetText("|cffffd700Precio:|r " .. MoneyString(effectivePrice) ..
            "  |cffff6060(-" .. discountPercent .. "%)|r  |cff909090" .. MoneyString(basePrice) .. "|r")
    else
        detailsPrice:SetText("|cffffd700Precio:|r " .. MoneyString(effectivePrice) .. "|r")
    end
    detailsReqTitle:SetText("Cómo desbloquearla")
    detailsReqText:SetText(RequirementText(m))

    local state = GetState(selectedIndex)
    local canBuy = false
    if state == nil then
        detailsStatus:SetText("|cffaaaaaaSincronizando con el servidor...|r")
    elseif state == 1 then
        detailsStatus:SetText("|cff808080Ya has aprendido esta montura.|r")
    elseif state == 3 then
        detailsStatus:SetText("|cffff4040Bloqueada por requisitos base.|r\n|cffcccccc" .. BaseRequirementText(m) .. "|r")
    elseif state == 2 then
        detailsStatus:SetText("|cffff4040Bloqueada: " .. RequirementText(m) .. "|r")
    elseif state == 0 then
        local money = GetMoney and GetMoney() or 0
        if money < effectivePrice then
            detailsStatus:SetText("|cffff8080Sin oro suficiente.|r\n|cffccccccTe faltan " .. MoneyString(effectivePrice - money) .. "|r")
        else
            canBuy = true
            detailsStatus:SetText("|cff00ff00Disponible para comprar.|r\n|cffccccccTu oro: " .. MoneyString(money) .. "|r")
        end
    else
        detailsStatus:SetText("|cffff4040Estado desconocido.|r")
    end

    if pendingBuy then
        if pendingBuy == m.spell then
            detailsStatus:SetText("|cffffd700Comprando...|r")
        end
        canBuy = false
    end

    if canBuy then
        buyButton:Enable()
    else
        buyButton:Disable()
    end
    if favButton then favButton:SetText(FAVORITES[m.spell] and "Quitar favorita" or "Añadir favorita") end

    -- El modelo también se actualiza al cambiar la selección.
    SetPreview(m)
end

SelectMount = function(index)
    if not CATALOG[index] then return end
    selectedIndex = index
    for rowIndex, row in ipairs(rows) do
        if row.selected then
            if rowIndex == index then row.selected:SetAlpha(1) else row.selected:SetAlpha(0) end
        end
    end
    UpdateDetails()
end

local function BuySelected()
    if not selectedIndex or pendingBuy then return end
    local m = CATALOG[selectedIndex]
    if not m then return end
    local state = GetState(selectedIndex)
    if state ~= 0 then return end
    pendingBuy = m.spell
    pendingBuySince = GetTime and GetTime() or 0
    SendAddon("BUY:" .. tostring(m.spell))
    UpdateDetails()
end

local function OnShopUpdate()
    local now = GetTime and GetTime() or 0
    if pendingBuy and now - pendingBuySince > 6 then
        pendingBuy = nil
        if selectedIndex then UpdateDetails() end
        if detailsStatus then detailsStatus:SetText("|cffff4040No se recibió respuesta del servidor. Inténtalo de nuevo.|r") end
    end
    if frame and frame:IsShown() and awaitingSync and now - lastSyncRequest > 2 then
        lastSyncRequest = now
        syncPending = nil
        SendAddon("HELLO")
    end
    if previewRefreshUntil > 0 and now < previewRefreshUntil and previewModel and previewModel:IsShown() and previewModel.SetCamera then
        pcall(previewModel.SetCamera, previewModel, 0)
    end
    if previewVerifyAt > 0 and now >= previewVerifyAt then
        previewRefreshUntil = 0
        previewVerifyAt = 0
        if selectedIndex and previewModel and previewModel:IsShown() then
            local loaded = true
            local probed = false
            if MODERN_MODEL_API and previewModel.GetDisplayInfo then
                probed = true
                local ok, displayInfo = pcall(previewModel.GetDisplayInfo, previewModel)
                if ok then loaded = (tonumber(displayInfo) or 0) > 0 end
            elseif previewModel.GetModel then
                probed = true
                local ok, modelFile = pcall(previewModel.GetModel, previewModel)
                if ok then
                    -- En 3.3.5a GetModel puede devolver una tabla de modelo;
                    -- cualquier valor no vacío distinto de nil cuenta como cargado.
                    loaded = not (modelFile == nil or modelFile == "")
                end
            end
            if probed and not loaded then
                ShowPreviewFallback(CATALOG[selectedIndex],
                    "El cliente no pudo cargar el modelo 3D; se muestra el icono.",
                    "El modelo 3D no está cargado en el visor.")
            end
        end
    end
end

local function EnsureFrame()
    if frame then return end
    local parentWidth = UIParent:GetWidth()
    local parentHeight = UIParent:GetHeight()
    local width = math.min(1040, parentWidth - 56)
    local height = math.min(680, parentHeight - 70)
    local margin = 20
    local gap = 14
    local leftWidth = math.max(210, math.floor(width * 0.255))
    local previewWidth = math.max(190, math.floor(width * 0.265))
    local detailsWidth = width - margin * 2 - leftWidth - previewWidth - gap * 2
    if detailsWidth < 190 then detailsWidth = 190 end
    local topOffset = 174
    local bodyHeight = height - topOffset - 18
    local innerWidth = detailsWidth - 32

    frame = CreateBackdropFrame("TiendaMonturasFrame", UIParent)
    frame:SetSize(width, height)
    frame:SetPoint("CENTER")
    frame:SetFrameStrata("DIALOG")
    if frame.SetFrameLevel and GameMenuFrame and GameMenuFrame.GetFrameLevel then
        frame:SetFrameLevel(GameMenuFrame:GetFrameLevel() + 20)
    end
    frame:SetMovable(true)
    frame:EnableMouse(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", frame.StartMoving)
    frame:SetScript("OnDragStop", frame.StopMovingOrSizing)
    local mainBg = frame:CreateTexture(nil, "BACKGROUND")
    mainBg:SetTexture("Interface\\DialogFrame\\UI-DialogBox-Background")
    mainBg:SetAllPoints(frame)
    mainBg:SetVertexColor(1, 1, 1, 1)
    AddThinBorder(frame, 0.55, 0.42, 0.21, 0.95)
    frame:Hide()
    frame:SetScript("OnHide", function()
        if searchBox and searchBox.ClearFocus then searchBox:ClearFocus() end
        if previewModel then previewModel:Hide() end
    end)
    -- ESC cierra la tienda y devuelve el control al menú del juego.
    if UISpecialFrames then
        local alreadyListed = false
        for _, entryName in ipairs(UISpecialFrames) do
            if entryName == "TiendaMonturasFrame" then alreadyListed = true; break end
        end
        if not alreadyListed then table.insert(UISpecialFrames, "TiendaMonturasFrame") end
    end

    local header = frame:CreateTexture("TiendaMonturasHeader", "ARTWORK")
    header:SetTexture("Interface\\DialogFrame\\UI-DialogBox-Header")
    header:SetSize(280, 64)
    header:SetPoint("TOP", frame, "TOP", 0, 12)

    local title = frame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    title:SetPoint("TOP", header, "TOP", 0, -14)
    title:SetText("Tienda de monturas")

    local close = CreateFrame("Button", nil, frame, "UIPanelCloseButton")
    close:SetPoint("TOPRIGHT", -6, -6)

    local versionText = frame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    versionText:SetPoint("TOP", frame, "TOP", 0, -56)
    versionText:SetText("v" .. ADDON_VERSION)
    versionText:SetTextColor(0.62, 0.62, 0.62)

    local catalogLabel = frame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    catalogLabel:SetPoint("TOPLEFT", 22, -69)
    catalogLabel:SetText("Catálogo")
    catalogLabel:SetTextColor(1.00, 0.82, 0.20)
    listCountLabel = frame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    listCountLabel:SetPoint("TOPRIGHT", frame, "TOPLEFT", 20 + leftWidth, -71)
    listCountLabel:SetJustifyH("RIGHT")
    listCountLabel:SetText("")
    listCountLabel:SetTextColor(0.72, 0.72, 0.72)

    searchBox = CreateFrame("EditBox", nil, frame, "InputBoxTemplate")
    searchBox:SetSize(leftWidth - 2, 26)
    searchBox:SetPoint("TOPLEFT", 20, -84)
    searchBox:SetAutoFocus(false)
    searchBox:SetScript("OnEscapePressed", function(self) self:ClearFocus() end)
    searchHint = frame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    searchHint:SetPoint("LEFT", searchBox, "LEFT", 10, 0)
    searchHint:SetText("Buscar por nombre...")
    searchHint:SetTextColor(0.46, 0.50, 0.59)
    searchBox:SetScript("OnTextChanged", function(self)
        local text = self:GetText() or ""
        if searchHint then
            if text == "" then searchHint:Show() else searchHint:Hide() end
        end
        UpdateVisibleList()
    end)

    filterButton = CreateFrame("Button", nil, frame, "GameMenuButtonTemplate")
    filterButton:SetSize(leftWidth - 2, 24)
    filterButton:SetPoint("TOPLEFT", 20, -116)
    filterButton:SetScript("OnClick", CycleFilter)
    UpdateFilterButton()

    local smallButtonWidth = math.floor((leftWidth - 6) / 2)
    rarityButton = CreateFrame("Button", nil, frame, "GameMenuButtonTemplate")
    rarityButton:SetSize(smallButtonWidth, 22)
    rarityButton:SetPoint("TOPLEFT", 20, -143)
    rarityButton:SetScript("OnClick", CycleRarityFilter)
    UpdateRarityFilterButton()

    typeButton = CreateFrame("Button", nil, frame, "GameMenuButtonTemplate")
    typeButton:SetSize(smallButtonWidth, 22)
    typeButton:SetPoint("TOPLEFT", rarityButton, "TOPRIGHT", 4, 0)
    typeButton:SetScript("OnClick", CycleTypeFilter)
    UpdateTypeFilterButton()

    scrollFrame = CreateFrame("ScrollFrame", "TiendaMonturasScroll", frame, "UIPanelScrollFrameTemplate")
    scrollFrame:SetPoint("TOPLEFT", 20, -topOffset)
    scrollFrame:SetSize(leftWidth, bodyHeight)
    scrollFrame:EnableMouseWheel(true)
    scrollFrame:SetScript("OnMouseWheel", function(self, delta)
        local current = self:GetVerticalScroll() or 0
        local maximum = (scrollContent:GetHeight() or 0) - (self:GetHeight() or 0)
        if maximum < 0 then maximum = 0 end
        local target = current - (delta or 0) * ROW_HEIGHT * 3
        if target < 0 then target = 0 elseif target > maximum then target = maximum end
        self:SetVerticalScroll(target)
    end)

    scrollContent = CreateFrame("Frame", nil, scrollFrame)
    scrollContent:SetSize(leftWidth - 26, math.max(#CATALOG * ROW_HEIGHT, 1))
    scrollFrame:SetScrollChild(scrollContent)
    if scrollFrame.UpdateScrollChildRect then scrollFrame:UpdateScrollChildRect() end

    for index, m in ipairs(CATALOG) do
        local row = CreateFrame("Button", nil, scrollContent)
        row:SetSize(leftWidth - 26, ROW_HEIGHT - 2)
        row:RegisterForClicks("LeftButtonUp")

        row.selected = row:CreateTexture(nil, "BORDER")
        row.selected:SetTexture("Interface\\QuestFrame\\UI-QuestTitleHighlight")
        row.selected:SetBlendMode("ADD")
        row.selected:SetAllPoints(row)
        row.selected:SetAlpha(0)
        row.hover = row:CreateTexture(nil, "BORDER")
        row.hover:SetTexture("Interface\\QuestFrame\\UI-QuestTitleHighlight")
        row.hover:SetBlendMode("ADD")
        row.hover:SetAllPoints(row)
        row.hover:SetAlpha(0)

        row.icon = row:CreateTexture(nil, "ARTWORK")
        row.icon:SetSize(20, 20)
        row.icon:SetPoint("LEFT", 8, 0)
        row.name = row:CreateFontString(nil, "OVERLAY", "GameFontHighlight")
        row.name:SetPoint("LEFT", row.icon, "RIGHT", 8, 0)
        row.name:SetWidth(leftWidth - 92)
        row.name:SetJustifyH("LEFT")
        row.name:SetHeight(22)
        row.lock = row:CreateTexture(nil, "OVERLAY")
        row.lock:SetSize(14, 14)
        row.lock:SetPoint("RIGHT", -8, 0)
        row.lock:SetTexture("Interface\\Buttons\\LockButton-Locked-Up")
        row.owned = row:CreateTexture(nil, "OVERLAY")
        row.owned:SetSize(14, 14)
        row.owned:SetPoint("RIGHT", -8, 0)
        row.owned:SetTexture("Interface\\RaidFrame\\ReadyCheck-Ready")
        row:SetScript("OnEnter", function(self) if self.hover then self.hover:SetAlpha(0.55) end end)
        row:SetScript("OnLeave", function(self) if self.hover then self.hover:SetAlpha(0) end end)
        local i = index
        row:SetScript("OnClick", function() SelectMount(i) end)
        rows[index] = row
    end

    -- Fondo oscuro nativo como textura del marco principal (igual que el visor
    -- nativo de monturas de Hisha); el PlayerModel queda como hijo directo del
    -- marco, sin ningún panel intermedio que pueda taparlo.
    local previewBg = frame:CreateTexture(nil, "BACKGROUND")
    previewBg:SetTexture("Interface\\DialogFrame\\UI-DialogBox-Background-Dark")
    previewBg:SetPoint("TOPLEFT", frame, "TOPLEFT", 20 + leftWidth + gap, -topOffset)
    previewBg:SetPoint("BOTTOMRIGHT", frame, "TOPLEFT", 20 + leftWidth + gap + previewWidth, -topOffset - bodyHeight)

    previewFrame = CreateBackdropFrame(nil, frame)
    previewFrame:SetPoint("TOPLEFT", scrollFrame, "TOPRIGHT", gap, 0)
    previewFrame:SetSize(previewWidth, bodyHeight)
    AddThinBorder(previewFrame, 0.55, 0.42, 0.21, 0.85)
    local previewTitle = previewFrame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    previewTitle:SetPoint("TOPLEFT", 12, -10)
    previewTitle:SetText(ANDROID_MODEL_PORT and "Vista previa (icono)" or "Vista previa")
    previewTitle:SetTextColor(1.00, 0.82, 0.20)

    -- El visor se crea como ventana independiente por encima de la tienda.
    -- Así ningún fondo, marco hijo ni particularidad del panel puede taparlo.
    previewModel = CreateFrame("PlayerModel", "TiendaMonturasPreviewModel", UIParent)
    previewModel:SetFrameStrata("DIALOG")
    if previewModel.SetFrameLevel and frame.GetFrameLevel then
        previewModel:SetFrameLevel(frame:GetFrameLevel() + 30)
    end
    previewModel:SetSize(previewWidth - 16, bodyHeight - 64)
    previewModel:SetPoint("TOPLEFT", frame, "TOPLEFT", 20 + leftWidth + gap + 8, -topOffset - 30)
    previewModel:Hide()

    previewFallback = previewFrame:CreateTexture(nil, "ARTWORK")
    previewFallback:SetPoint("CENTER", 0, -8)
    previewFallback:SetSize(160, 160)
    previewFallback:Hide()

    previewHint = previewFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    previewHint:SetPoint("BOTTOM", 0, 8)
    previewHint:SetWidth(previewWidth - 24)
    previewHint:SetHeight(30)
    previewHint:SetJustifyH("CENTER")
    previewHint:SetWordWrap(true)
    previewHint:SetText(ANDROID_MODEL_PORT and "Modelo 3D no disponible en este cliente" or "Vista previa 3D")
    previewHint:SetTextColor(0.78, 0.78, 0.78)

    detailsFrame = CreateBackdropFrame(nil, frame)
    detailsFrame:SetPoint("TOPLEFT", previewFrame, "TOPRIGHT", gap, 0)
    detailsFrame:SetSize(detailsWidth, bodyHeight)
    local detailsBg = frame:CreateTexture(nil, "BACKGROUND")
    detailsBg:SetTexture("Interface\\DialogFrame\\UI-DialogBox-Background-Dark")
    detailsBg:SetPoint("TOPLEFT", detailsFrame, "TOPLEFT", 0, 0)
    detailsBg:SetPoint("BOTTOMRIGHT", detailsFrame, "BOTTOMRIGHT", 0, 0)
    AddThinBorder(detailsFrame, 0.55, 0.42, 0.21, 0.85)

    detailsName = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    detailsName:SetPoint("TOPLEFT", 16, -14)
    detailsName:SetWidth(innerWidth - 128)
    detailsName:SetHeight(44)
    detailsName:SetJustifyH("LEFT")
    detailsName:SetWordWrap(true)
    detailsName:SetText("Selecciona una montura")

    refreshButton = CreateFrame("Button", nil, detailsFrame, "UIPanelButtonTemplate")
    refreshButton:SetSize(84, 22)
    refreshButton:SetPoint("TOPRIGHT", detailsFrame, "TOPRIGHT", -16, -12)
    refreshButton:SetText("Actualizar")
    refreshButton:SetScript("OnClick", function()
        lastSyncRequest = 0
        RequestSync(true)
        if detailsStatus then detailsStatus:SetText("|cffffd700Actualizando tienda...|r") end
    end)

    favButton = CreateFrame("Button", nil, detailsFrame, "UIPanelButtonTemplate")
    favButton:SetSize(118, 22)
    favButton:SetPoint("TOPRIGHT", detailsFrame, "TOPRIGHT", -16, -42)
    favButton:SetText("Añadir favorita")
    favButton:SetScript("OnClick", function()
        if not selectedIndex then return end
        local m = CATALOG[selectedIndex]
        if not m then return end
        if FAVORITES[m.spell] then
            FAVORITES[m.spell] = nil
        else
            FAVORITES[m.spell] = true
        end
        UpdateVisibleList()
        UpdateDetails()
    end)

    detailsRarity = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    detailsRarity:SetPoint("TOPLEFT", 16, -63)

    detailsMeta = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    detailsMeta:SetPoint("TOPLEFT", 16, -87)
    detailsMeta:SetWidth(innerWidth)
    detailsMeta:SetHeight(38)
    detailsMeta:SetJustifyH("LEFT")
    detailsMeta:SetWordWrap(true)
    detailsMeta:SetTextColor(0.82, 0.82, 0.82)

    detailsPrice = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    detailsPrice:SetPoint("TOPLEFT", 16, -130)
    detailsPrice:SetWidth(innerWidth)
    detailsPrice:SetJustifyH("LEFT")

    detailsReqTitle = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    detailsReqTitle:SetPoint("TOPLEFT", 16, -158)
    detailsReqTitle:SetText("Cómo desbloquearla")
    detailsReqTitle:SetTextColor(1.00, 0.82, 0.20)

    detailsReqText = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    detailsReqText:SetPoint("TOPLEFT", 16, -182)
    detailsReqText:SetWidth(innerWidth)
    detailsReqText:SetHeight(125)
    detailsReqText:SetJustifyH("LEFT")
    detailsReqText:SetJustifyV("TOP")
    detailsReqText:SetWordWrap(true)
    detailsReqText:SetTextColor(0.90, 0.90, 0.90)
    detailsReqText:SetText("Pulsa una montura de la lista para ver su modelo y sus requisitos.")

    detailsStatus = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    detailsStatus:SetPoint("BOTTOMLEFT", detailsFrame, "BOTTOMLEFT", 16, 48)
    detailsStatus:SetWidth(innerWidth)
    detailsStatus:SetHeight(54)
    detailsStatus:SetJustifyH("LEFT")
    detailsStatus:SetJustifyV("BOTTOM")
    detailsStatus:SetWordWrap(true)

    buyButton = CreateFrame("Button", nil, detailsFrame, "GameMenuButtonTemplate")
    buyButton:SetSize(160, 24)
    buyButton:SetPoint("BOTTOMRIGHT", detailsFrame, "BOTTOMRIGHT", -16, 14)
    buyButton:SetText("Comprar")
    buyButton:SetScript("OnClick", BuySelected)
    buyButton:Disable()

    frame:SetScript("OnUpdate", OnShopUpdate)
    UpdateVisibleList()
end

local function OpenShop()
    EnsureFrame()
    frame:Show()
    UpdateFilterButton()
    UpdateVisibleList()
    if not selectedIndex and visibleIndices[1] then
        SelectMount(visibleIndices[1])
    end
    if selectedIndex then UpdateDetails() end
    RequestSync(true)
end

-- Botón "Tienda" al final del menú Escape. En Wrath los botones nativos están
-- encadenados de arriba abajo y el último es GameMenuButtonContinue; colocamos
-- Tienda justo debajo con el mismo ancho, alto y separación que los demás y
-- ampliamos el marco lo justo para que quepa. No se mueve ningún botón nativo.
if GameMenuFrame then
    local menuButton, menuBaseHeight
    local MENU_GAP = 16
    local function LayoutGameMenu()
        if not menuButton then
            local ok, menuError = pcall(function()
                menuButton = CreateFrame("Button", "GameMenuButtonTienda", GameMenuFrame, "GameMenuButtonTemplate")
                menuButton:SetText("Tienda")
                menuButton:SetScript("OnClick", function() OpenShop() end)
            end)
            if not ok then
                if DEFAULT_CHAT_FRAME then
                    DEFAULT_CHAT_FRAME:AddMessage("|cffff4040TiendaMonturas:|r no se pudo crear el botón del menú: " .. tostring(menuError))
                end
                return
            end
        end
        local continueButton = GameMenuButtonContinue
        if not continueButton then return end
        menuButton:SetSize(continueButton:GetWidth(), continueButton:GetHeight())
        menuButton:ClearAllPoints()
        menuButton:SetPoint("TOPLEFT", continueButton, "BOTTOMLEFT", 0, -MENU_GAP)
        if not menuBaseHeight then
            menuBaseHeight = GameMenuFrame:GetHeight()
        end
        GameMenuFrame:SetHeight(menuBaseHeight + MENU_GAP + menuButton:GetHeight())
    end
    GameMenuFrame:HookScript("OnShow", LayoutGameMenu)
    if GameMenuFrame:IsShown() then LayoutGameMenu() end
end

SLASH_TIENDAMONTURAS1 = "/tienda"
SLASH_TIENDAMONTURAS2 = "/shop"
SlashCmdList["TIENDAMONTURAS"] = function()
    OpenShop()
end

SLASH_TIENDADIAG1 = "/tiendadiag"
SlashCmdList["TIENDADIAG"] = function()
    local frameHeight = frame and frame:GetHeight() or 0
    local scrollHeight = scrollFrame and scrollFrame:GetHeight() or 0
    local contentHeight = scrollContent and scrollContent:GetHeight() or 0
    local modelFile = "n/d"
    if previewModel and previewModel.GetModel then
        local ok, value = pcall(previewModel.GetModel, previewModel)
        if ok then modelFile = type(value) .. ":" .. tostring(value) end
    end
    local displayInfo = "n/d"
    if previewModel and previewModel.GetDisplayInfo then
        local ok, value = pcall(previewModel.GetDisplayInfo, previewModel)
        if ok then displayInfo = tostring(value) end
    end
    local build = "n/d"
    if GetBuildInfo then
        local ok, value = pcall(GetBuildInfo)
        if ok then build = tostring(value) end
    end
    local apiKind = MODERN_MODEL_API and "moderna" or "clasica"
    local displayIdSent = "n/d"
    if selectedIndex and CATALOG[selectedIndex] then
        local sent = displayIds[CATALOG[selectedIndex].spell]
        if sent then displayIdSent = tostring(sent) end
    end
    DEFAULT_CHAT_FRAME:AddMessage(string.format(
        "|cffffd700Tienda diag:|r v%s api=%s backdropTemplate=%s build=%s catalogo=%d filas=%d visibles=%d estado=%d marco=%d scroll=%d contenido=%d modelo=%s clienteAndroid=%s archivo3D=%s displayInfo=%s displayEnviado=%s error3D=%s",
        ADDON_VERSION,
        apiKind,
        tostring(BackdropTemplateMixin ~= nil),
        build,
        #CATALOG, #rows, #visibleIndices, stateString and #stateString or 0,
        frameHeight, scrollHeight, contentHeight,
        previewModel and previewModel:IsShown() and "visible" or "oculto",
        ANDROID_MODEL_PORT and "si" or "no",
        modelFile,
        displayInfo,
        displayIdSent,
        lastPreviewError or "ninguno"))
end
