-- TiendaMonturas: ventana de la tienda de monturas para WoW 3.3.5a.
-- Se abre desde el botón "Tienda" del menú Escape, con /tienda o con /shop.
-- El addon solo muestra la interfaz y solicita compras; el servidor decide
-- precios, requisitos, oro y entrega.

local PREFIX = "TMSHOP"
local ROW_HEIGHT = 28
local ADDON_VERSION = "1.0.4"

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

local DEFAULTS = TM_DEFAULT_PRICES or {}
local CATALOG = TM_CATALOG or {}
local tierPrices = {}
for k, v in pairs(DEFAULTS) do tierPrices[k] = v end

local stateString = nil
local overrides = {}
local syncPending = nil
local pendingBuy = nil
local pendingBuySince = 0
local lastSyncRequest = 0
local awaitingSync = false
local filterMode = "all"
local selectedIndex = nil
local lastPreviewError = nil
local previewCameraRefreshUntil = 0
local previewVerifyAt = 0

local frame, searchBox, filterButton, scrollFrame, scrollContent
local previewFrame, previewModel, previewFallback
local searchHint
local detailsFrame, detailsName, detailsRarity, detailsMeta, detailsPrice
local detailsReqTitle, detailsReqText, detailsStatus, buyButton
local previewHint
-- El port Android de WoW 3.3.5a dibuja en PlayerModel modelos de unidades,
-- pero implementa SetCreature/SetDisplayInfo como funciones vacías.
local ANDROID_MODEL_PORT = (type(__AndroidModelSetUnit) == "function")
    or (type(__AndroidModelSetRotation) == "function")
    or (type(__AndroidPortraitRequest) == "function")
local rows = {}
local visibleIndices = {}
local UpdateVisibleList, UpdateDetails, SelectMount, UpdateFilterButton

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

local function GetPrice(m)
    if overrides[m.spell] ~= nil then return overrides[m.spell] end
    if tierPrices[m.rarity] ~= nil then return tierPrices[m.rarity] end
    if DEFAULTS[m.rarity] ~= nil then return DEFAULTS[m.rarity] end
    return 0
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
            syncPending = { count = tonumber(count), version = version, parts = {}, overrideText = "", tiers = {} }
        end
    elseif cmd == "TIERS" and syncPending then
        for key, value in rest:gmatch("([%w_]+)=(%d+)") do
            syncPending.tiers[key] = tonumber(value)
        end
    elseif cmd == "OVR" and syncPending then
        syncPending.overrideText = syncPending.overrideText .. rest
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
events:SetScript("OnEvent", function(_, event, prefix, msg, channel, sender)
    if event == "CHAT_MSG_ADDON" then
        if prefix == PREFIX and sender == UnitName("player") then
            OnServerMessage(msg)
        end
    elseif event == "PLAYER_ENTERING_WORLD" then
        RequestSync(true)
    end
end)

if RegisterAddonMessagePrefix then
    pcall(RegisterAddonMessagePrefix, PREFIX)
end

-- ---------------------------------------------------------------------------
-- Interfaz
-- ---------------------------------------------------------------------------

local WHITE_TEXTURE = "Interface\\ChatFrame\\ChatFrameBackground"

local function SolidTexture(parent, layer, r, g, b, a)
    local texture = parent:CreateTexture(nil, layer or "BACKGROUND")
    texture:SetTexture(WHITE_TEXTURE)
    texture:SetVertexColor(r, g, b, a or 1)
    return texture
end

-- Fondo y borde opacos propios: no depende de SetBackdrop ni de plantillas.
local function StylePanel(parent, r, g, b, a, br, bg, bb)
    local fill = SolidTexture(parent, "BACKGROUND", r, g, b, a)
    fill:SetAllPoints(parent)

    local top = SolidTexture(parent, "BORDER", br, bg, bb, 0.95)
    top:SetPoint("TOPLEFT", parent, "TOPLEFT", 1, -1)
    top:SetPoint("TOPRIGHT", parent, "TOPRIGHT", -1, -1)
    top:SetHeight(1)

    local bottom = SolidTexture(parent, "BORDER", br, bg, bb, 0.95)
    bottom:SetPoint("BOTTOMLEFT", parent, "BOTTOMLEFT", 1, 1)
    bottom:SetPoint("BOTTOMRIGHT", parent, "BOTTOMRIGHT", -1, 1)
    bottom:SetHeight(1)

    local left = SolidTexture(parent, "BORDER", br, bg, bb, 0.95)
    left:SetPoint("TOPLEFT", parent, "TOPLEFT", 1, -1)
    left:SetPoint("BOTTOMLEFT", parent, "BOTTOMLEFT", 1, 1)
    left:SetWidth(1)

    local right = SolidTexture(parent, "BORDER", br, bg, bb, 0.95)
    right:SetPoint("TOPRIGHT", parent, "TOPRIGHT", -1, -1)
    right:SetPoint("BOTTOMRIGHT", parent, "BOTTOMRIGHT", -1, 1)
    right:SetWidth(1)

    return fill
end

UpdateFilterButton = function()
    if not filterButton then return end
    local label
    if filterMode == "all" then label = "Todas las monturas"
    elseif filterMode == "buyable" then label = "Solo comprables"
    elseif filterMode == "unlocked" then label = "Comprables y aprendidas"
    else label = "Todas las monturas" end
    filterButton:SetText(label)
end

local function CycleFilter()
    if filterMode == "all" then filterMode = "buyable"
    elseif filterMode == "buyable" then filterMode = "unlocked"
    else filterMode = "all" end
    UpdateFilterButton()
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
        if query == "" or string.find(name, query, 1, true) then
            local pass = true
            if filterMode == "buyable" then pass = state == 0
            elseif filterMode == "unlocked" then pass = state == 0 or state == 1 end
            if pass then shown[#shown + 1] = index end
        end
    end
    visibleIndices = shown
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
    previewCameraRefreshUntil = 0
    previewVerifyAt = 0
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
            if previewModel.SetCamera then previewModel:SetCamera(0) end
            previewModel:SetModelScale(1)
            previewModel:SetPosition(0, 0, -2)
            previewModel:SetFacing(0)
        end)
    end
    if ok then
        previewModel:Show()
        previewFallback:Hide()
        lastPreviewError = nil
        previewVerifyAt = (GetTime and GetTime() or 0) + 2
        -- Los PlayerModel creados por código no siempre heredan cámara por defecto:
        -- SetCamera(0) es necesario en Wrath y se reaplica mientras carga el modelo.
        previewCameraRefreshUntil = (GetTime and GetTime() or 0) + 3
        if previewHint then previewHint:SetText("Vista previa 3D — clic para girar") end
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

    detailsPrice:SetText("|cffffd700Precio:|r " .. MoneyString(GetPrice(m)) .. "|r")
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
        detailsStatus:SetText("|cff00ff00Disponible para comprar.|r")
        canBuy = true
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
        if detailsStatus then detailsStatus:SetText("|cffff4040No se recibió respuesta del servidor. Inténtalo de nuevo.|r") end
        if selectedIndex then UpdateDetails() end
    end
    if frame and frame:IsShown() and awaitingSync and now - lastSyncRequest > 2 then
        lastSyncRequest = now
        syncPending = nil
        SendAddon("HELLO")
    end
    if previewModel and previewModel:IsShown() and now < previewCameraRefreshUntil and previewModel.SetCamera then
        pcall(previewModel.SetCamera, previewModel, 0)
    end
    if previewVerifyAt > 0 and now >= previewVerifyAt then
        previewVerifyAt = 0
        if selectedIndex and previewModel and previewModel:IsShown() and previewModel.GetModel then
            local ok, modelFile = pcall(previewModel.GetModel, previewModel)
            if ok and (modelFile == nil or modelFile == "") then
                ShowPreviewFallback(CATALOG[selectedIndex],
                    "El cliente no pudo cargar el modelo 3D; se muestra el icono.",
                    "GetModel devolvió un valor vacío.")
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
    local topOffset = 148
    local bodyHeight = height - topOffset - 18
    local innerWidth = detailsWidth - 32

    frame = CreateFrame("Frame", "TiendaMonturasFrame", UIParent)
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
    StylePanel(frame, 0.017, 0.022, 0.038, 0.985, 0.50, 0.39, 0.20)
    frame:Hide()
    frame:SetScript("OnHide", function()
        if searchBox and searchBox.ClearFocus then searchBox:ClearFocus() end
    end)
    -- ESC cierra la tienda y devuelve el control al menú del juego.
    if UISpecialFrames then
        local alreadyListed = false
        for _, entryName in ipairs(UISpecialFrames) do
            if entryName == "TiendaMonturasFrame" then alreadyListed = true; break end
        end
        if not alreadyListed then table.insert(UISpecialFrames, "TiendaMonturasFrame") end
    end

    local headerBg = SolidTexture(frame, "BACKGROUND", 0.036, 0.047, 0.075, 1)
    headerBg:SetPoint("TOPLEFT", frame, "TOPLEFT", 2, -2)
    headerBg:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -2, -2)
    headerBg:SetHeight(56)
    local headerLine = SolidTexture(frame, "BORDER", 0.55, 0.42, 0.21, 0.9)
    headerLine:SetPoint("TOPLEFT", frame, "TOPLEFT", 2, -58)
    headerLine:SetPoint("TOPRIGHT", frame, "TOPRIGHT", -2, -58)
    headerLine:SetHeight(1)

    local title = frame:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    title:SetPoint("TOPLEFT", 24, -11)
    title:SetText("Tienda de monturas")
    title:SetTextColor(1.00, 0.82, 0.35)
    local subtitle = frame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    subtitle:SetPoint("TOPLEFT", 24, -37)
    subtitle:SetText("v" .. ADDON_VERSION .. "  •  Compra con oro  •  Requisitos por personaje")
    subtitle:SetTextColor(0.62, 0.67, 0.79)

    local close = CreateFrame("Button", nil, frame, "UIPanelCloseButton")
    close:SetPoint("TOPRIGHT", -8, -8)

    local catalogLabel = frame:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
    catalogLabel:SetPoint("TOPLEFT", 22, -67)
    catalogLabel:SetText("CATÁLOGO")
    catalogLabel:SetTextColor(0.92, 0.76, 0.38)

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

    filterButton = CreateFrame("Button", nil, frame, "UIPanelButtonTemplate")
    filterButton:SetSize(leftWidth - 2, 22)
    filterButton:SetPoint("TOPLEFT", 20, -117)
    filterButton:SetScript("OnClick", CycleFilter)
    UpdateFilterButton()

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

        local odd = (index % 2 == 1)
        row.bg = SolidTexture(row, "BACKGROUND", odd and 0.090 or 0.070, odd and 0.105 or 0.085, odd and 0.155 or 0.125, 0.72)
        row.bg:SetAllPoints(row)
        row.selected = SolidTexture(row, "BORDER", 0.52, 0.38, 0.15, 0.58)
        row.selected:SetAllPoints(row)
        row.selected:SetAlpha(0)
        row.hover = SolidTexture(row, "BORDER", 0.22, 0.31, 0.47, 0.38)
        row.hover:SetAllPoints(row)
        row.hover:SetAlpha(0)

        row.icon = row:CreateTexture(nil, "ARTWORK")
        row.icon:SetSize(20, 20)
        row.icon:SetPoint("LEFT", 8, 0)
        row.name = row:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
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
        row:SetScript("OnEnter", function(self) if self.hover then self.hover:SetAlpha(1) end end)
        row:SetScript("OnLeave", function(self) if self.hover then self.hover:SetAlpha(0) end end)
        local i = index
        row:SetScript("OnClick", function() SelectMount(i) end)
        rows[index] = row
    end

    previewFrame = CreateFrame("Frame", nil, frame)
    previewFrame:SetPoint("TOPLEFT", scrollFrame, "TOPRIGHT", gap, 0)
    previewFrame:SetSize(previewWidth, bodyHeight)
    StylePanel(previewFrame, 0.018, 0.027, 0.050, 1, 0.37, 0.31, 0.18)
    local previewTitle = previewFrame:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
    previewTitle:SetPoint("TOPLEFT", 12, -10)
    previewTitle:SetText(ANDROID_MODEL_PORT and "VISTA PREVIA (ICONO)" or "VISTA PREVIA 3D")
    previewTitle:SetTextColor(0.92, 0.76, 0.38)

    -- El modelo se crea como hijo directo del marco principal, por encima del
    -- panel de vista previa. Así funciona igual que los visores nativos de
    -- WoW 3.3.5a y no queda tapado por los fondos/bordes de previewFrame.
    previewModel = CreateFrame("PlayerModel", "TiendaMonturasPreviewModel", frame)
    previewModel:SetSize(previewWidth - 16, bodyHeight - 64)
    previewModel:SetPoint("TOPLEFT", previewFrame, "TOPLEFT", 8, -30)
    if previewModel.SetFrameLevel and previewFrame.GetFrameLevel then
        previewModel:SetFrameLevel(previewFrame:GetFrameLevel() + 5)
    end
    previewModel:EnableMouse(true)
    previewModel:SetScript("OnMouseDown", function(self, button)
        if button == "LeftButton" and self:IsShown() then
            self:SetFacing((self.GetFacing and self.GetFacing(self) or 0) + 0.35)
        end
    end)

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
    previewHint:SetText(ANDROID_MODEL_PORT and "Modelo 3D no disponible en este cliente" or "Vista previa 3D — clic para girar")
    previewHint:SetTextColor(0.60, 0.65, 0.76)

    detailsFrame = CreateFrame("Frame", nil, frame)
    detailsFrame:SetPoint("TOPLEFT", previewFrame, "TOPRIGHT", gap, 0)
    detailsFrame:SetSize(detailsWidth, bodyHeight)
    StylePanel(detailsFrame, 0.031, 0.040, 0.068, 0.99, 0.37, 0.31, 0.18)

    detailsName = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    detailsName:SetPoint("TOPLEFT", 16, -14)
    detailsName:SetWidth(innerWidth)
    detailsName:SetHeight(44)
    detailsName:SetJustifyH("LEFT")
    detailsName:SetWordWrap(true)
    detailsName:SetTextColor(0.98, 0.94, 0.82)
    detailsName:SetText("Selecciona una montura")

    detailsRarity = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    detailsRarity:SetPoint("TOPLEFT", 16, -63)

    detailsMeta = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    detailsMeta:SetPoint("TOPLEFT", 16, -87)
    detailsMeta:SetWidth(innerWidth)
    detailsMeta:SetHeight(38)
    detailsMeta:SetJustifyH("LEFT")
    detailsMeta:SetWordWrap(true)
    detailsMeta:SetTextColor(0.70, 0.74, 0.84)

    detailsPrice = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    detailsPrice:SetPoint("TOPLEFT", 16, -130)
    detailsPrice:SetWidth(innerWidth)
    detailsPrice:SetJustifyH("LEFT")

    detailsReqTitle = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    detailsReqTitle:SetPoint("TOPLEFT", 16, -162)
    detailsReqTitle:SetText("CÓMO DESBLOQUEARLA")
    detailsReqTitle:SetTextColor(0.92, 0.76, 0.38)

    detailsReqText = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    detailsReqText:SetPoint("TOPLEFT", 16, -188)
    detailsReqText:SetWidth(innerWidth)
    detailsReqText:SetHeight(120)
    detailsReqText:SetJustifyH("LEFT")
    detailsReqText:SetJustifyV("TOP")
    detailsReqText:SetWordWrap(true)
    detailsReqText:SetTextColor(0.82, 0.85, 0.92)
    detailsReqText:SetText("Pulsa una montura de la lista para ver su modelo y sus requisitos.")

    local statusBg = detailsFrame:CreateTexture(nil, "BORDER")
    statusBg:SetTexture(WHITE_TEXTURE)
    statusBg:SetVertexColor(0.095, 0.115, 0.16, 0.86)
    statusBg:SetSize(innerWidth, 64)
    statusBg:SetPoint("BOTTOMLEFT", detailsFrame, "BOTTOMLEFT", 16, 50)
    local statusAccent = detailsFrame:CreateTexture(nil, "BORDER")
    statusAccent:SetTexture(WHITE_TEXTURE)
    statusAccent:SetVertexColor(0.90, 0.72, 0.32, 0.9)
    statusAccent:SetSize(3, 64)
    statusAccent:SetPoint("BOTTOMLEFT", statusBg, "BOTTOMLEFT", 0, 0)

    detailsStatus = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    detailsStatus:SetPoint("TOPLEFT", statusBg, "TOPLEFT", 9, -7)
    detailsStatus:SetWidth(innerWidth - 20)
    detailsStatus:SetHeight(52)
    detailsStatus:SetJustifyH("LEFT")
    detailsStatus:SetJustifyV("TOP")
    detailsStatus:SetWordWrap(true)

    buyButton = CreateFrame("Button", nil, detailsFrame, "UIPanelButtonTemplate")
    buyButton:SetSize(154, 26)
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

-- Botón "Tienda" acoplado encima del menú Escape. No modificamos el tamaño,
-- los anclajes ni los botones nativos de GameMenuFrame; así el menú conserva
-- su comportamiento original de apertura/cierre y nunca queda oculto por error.
if GameMenuFrame then
    local menuButton = CreateFrame("Button", "GameMenuButtonTienda", UIParent, "GameMenuButtonTemplate")
    menuButton:SetText("Tienda")
    menuButton:SetSize(156, 24)
    menuButton:SetPoint("BOTTOM", GameMenuFrame, "TOP", 0, 3)
    menuButton:SetFrameStrata("DIALOG")
    if menuButton.SetFrameLevel and GameMenuFrame.GetFrameLevel then
        menuButton:SetFrameLevel(GameMenuFrame:GetFrameLevel() + 5)
    end
    menuButton:SetScript("OnClick", function() OpenShop() end)
    menuButton:Hide()
    GameMenuFrame:HookScript("OnShow", function() menuButton:Show() end)
    GameMenuFrame:HookScript("OnHide", function() menuButton:Hide() end)
    if GameMenuFrame:IsShown() then menuButton:Show() end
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
        if ok then modelFile = tostring(value) end
    end
    DEFAULT_CHAT_FRAME:AddMessage(string.format(
        "|cffffd700Tienda diag:|r v%s catalogo=%d filas=%d visibles=%d estado=%d marco=%d scroll=%d contenido=%d modelo=%s clienteAndroid=%s archivo3D=%s error3D=%s",
        ADDON_VERSION,
        #CATALOG, #rows, #visibleIndices, stateString and #stateString or 0,
        frameHeight, scrollHeight, contentHeight,
        previewModel and previewModel:IsShown() and "visible" or "oculto",
        ANDROID_MODEL_PORT and "si" or "no",
        modelFile,
        lastPreviewError or "ninguno"))
end
