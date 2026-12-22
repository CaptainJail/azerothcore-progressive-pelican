-- TiendaMonturas: ventana de la tienda de monturas para WoW 3.3.5a.
-- Se abre desde el botón "Tienda" del menú Escape, con /tienda o con /shop.
-- El addon solo muestra la interfaz y solicita compras; el servidor decide
-- precios, requisitos, oro y entrega.

local PREFIX = "TMSHOP"
local ROW_HEIGHT = 26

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

local frame, searchBox, filterButton, scrollFrame, scrollContent
local previewFrame, previewModel, previewFallback
local detailsFrame, detailsName, detailsRarity, detailsMeta, detailsPrice
local detailsReqTitle, detailsReqText, detailsStatus, buyButton
local previewHint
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

local function SetBackdrop(f)
    f:SetBackdrop({
        bgFile = "Interface\\DialogFrame\\UI-DialogBox-Background",
        edgeFile = "Interface\\DialogFrame\\UI-DialogBox-Border",
        tile = true,
        tileSize = 32,
        edgeSize = 32,
        insets = { left = 11, right = 12, top = 12, bottom = 11 },
    })
    f:SetBackdropColor(0.04, 0.04, 0.07, 0.96)
end

UpdateFilterButton = function()
    if not filterButton then return end
    local label
    if filterMode == "all" then label = "Filtro: Todas"
    elseif filterMode == "buyable" then label = "Filtro: Comprables"
    elseif filterMode == "unlocked" then label = "Filtro: Desbloqueadas"
    else label = "Filtro: Todas" end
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

local function SetPreview(m)
    if not previewFrame then return end
    if not m or not m.preview or m.preview == 0 then
        if previewModel then previewModel:Hide() end
        if previewFallback then previewFallback:Show() end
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
        previewModel:Show()
        previewFallback:Hide()
        lastPreviewError = nil
        if previewHint then previewHint:SetText("Vista previa 3D — pulsa para girar") end
    else
        if previewModel then previewModel:Hide() end
        previewFallback:SetTexture(getSpellTexture(m))
        previewFallback:Show()
        if previewHint then previewHint:SetText("Vista 3D no disponible; se muestra el icono") end
        lastPreviewError = tostring(previewError)
        if lastPreviewError ~= "nil" and DEFAULT_CHAT_FRAME then
            DEFAULT_CHAT_FRAME:AddMessage("|cffff4040Tienda:|r Vista previa 3D: " .. lastPreviewError)
        end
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

    detailsPrice:SetText("Precio: " .. MoneyString(GetPrice(m)) .. "|r")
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
end

local function EnsureFrame()
    if frame then return end
    local parentWidth = UIParent:GetWidth()
    local parentHeight = UIParent:GetHeight()
    local width = math.min(1020, parentWidth - 80)
    local height = math.min(650, parentHeight - 100)
    local leftWidth = math.max(190, math.floor(width * 0.25))
    local previewWidth = math.max(180, math.floor(width * 0.27))
    local detailsWidth = width - 36 - leftWidth - previewWidth - 30
    if detailsWidth < 190 then detailsWidth = 190 end
    local topOffset = 104
    local bodyHeight = height - topOffset - 20

    frame = CreateFrame("Frame", "TiendaMonturasFrame", UIParent)
    frame:SetSize(width, height)
    frame:SetPoint("CENTER")
    frame:SetFrameStrata("DIALOG")
    frame:SetMovable(true)
    frame:EnableMouse(true)
    frame:RegisterForDrag("LeftButton")
    frame:SetScript("OnDragStart", frame.StartMoving)
    frame:SetScript("OnDragStop", frame.StopMovingOrSizing)
    SetBackdrop(frame)
    frame:Hide()

    local title = frame:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    title:SetPoint("TOP", 0, -16)
    title:SetText("Tienda de monturas")

    local close = CreateFrame("Button", nil, frame, "UIPanelCloseButton")
    close:SetPoint("TOPRIGHT", -6, -6)

    searchBox = CreateFrame("EditBox", nil, frame, "InputBoxTemplate")
    searchBox:SetSize(leftWidth - 8, 24)
    searchBox:SetPoint("TOPLEFT", 18, -46)
    searchBox:SetAutoFocus(false)
    searchBox:SetScript("OnEscapePressed", function(self) self:ClearFocus() end)
    searchBox:SetScript("OnTextChanged", function() UpdateVisibleList() end)
    local searchLabel = frame:CreateFontString(nil, "OVERLAY", "GameFontNormalSmall")
    searchLabel:SetPoint("TOPLEFT", 20, -35)
    searchLabel:SetText("Buscar montura")

    filterButton = CreateFrame("Button", nil, frame, "UIPanelButtonTemplate")
    filterButton:SetSize(leftWidth, 22)
    filterButton:SetPoint("TOPLEFT", 18, -76)
    filterButton:SetScript("OnClick", CycleFilter)
    UpdateFilterButton()

    scrollFrame = CreateFrame("ScrollFrame", "TiendaMonturasScroll", frame, "UIPanelScrollFrameTemplate")
    scrollFrame:SetPoint("TOPLEFT", 18, -topOffset)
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
        row:SetSize(leftWidth - 28, ROW_HEIGHT - 2)
        row:RegisterForClicks("LeftButtonUp")
        local highlight = row:CreateTexture(nil, "HIGHLIGHT")
        highlight:SetAllPoints(row)
        highlight:SetTexture("Interface\\QuestFrame\\UI-QuestTitleHighlight")
        highlight:SetBlendMode("ADD")

        row.icon = row:CreateTexture(nil, "ARTWORK")
        row.icon:SetSize(18, 18)
        row.icon:SetPoint("LEFT", 2, 0)
        row.name = row:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
        row.name:SetPoint("LEFT", row.icon, "RIGHT", 6, 0)
        row.name:SetWidth(leftWidth - 82)
        row.name:SetJustifyH("LEFT")
        row.name:SetHeight(20)
        row.lock = row:CreateTexture(nil, "OVERLAY")
        row.lock:SetSize(14, 14)
        row.lock:SetPoint("RIGHT", -4, 0)
        row.lock:SetTexture("Interface\\Buttons\\LockButton-Locked-Up")
        row.owned = row:CreateTexture(nil, "OVERLAY")
        row.owned:SetSize(14, 14)
        row.owned:SetPoint("RIGHT", -4, 0)
        row.owned:SetTexture("Interface\\RaidFrame\\ReadyCheck-Ready")
        local i = index
        row:SetScript("OnClick", function() SelectMount(i) end)
        rows[index] = row
    end

    previewFrame = CreateFrame("Frame", nil, frame)
    previewFrame:SetPoint("TOPLEFT", scrollFrame, "TOPRIGHT", 14, 0)
    previewFrame:SetSize(previewWidth, bodyHeight)
    previewFrame:SetBackdrop({
        bgFile = "Interface\\Tooltips\\UI-Tooltip-Background",
        edgeFile = "Interface\\Tooltips\\UI-Tooltip-Border",
        tile = true,
        tileSize = 16,
        edgeSize = 16,
        insets = { left = 4, right = 4, top = 4, bottom = 4 },
    })
    previewFrame:SetBackdropColor(0.01, 0.01, 0.025, 0.95)

    previewModel = CreateFrame("PlayerModel", "TiendaMonturasPreviewModel", previewFrame)
    previewModel:SetSize(previewWidth - 8, bodyHeight - 30)
    previewModel:SetPoint("TOPLEFT", previewFrame, "TOPLEFT", 4, -4)
    previewModel:EnableMouse(true)
    previewModel:SetScript("OnMouseDown", function(self, button)
        if button == "LeftButton" and self:IsShown() then
            self:SetFacing((self.GetFacing and self.GetFacing(self) or 0) + 0.35)
        end
    end)
    previewModel:Hide()

    previewFallback = previewFrame:CreateTexture(nil, "ARTWORK")
    previewFallback:SetPoint("CENTER", 0, 8)
    previewFallback:SetSize(128, 128)
    previewFallback:Hide()

    previewHint = previewFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    previewHint:SetPoint("BOTTOM", 0, 6)
    previewHint:SetText("Vista previa 3D — pulsa para girar")

    detailsFrame = CreateFrame("Frame", nil, frame)
    detailsFrame:SetPoint("TOPLEFT", previewFrame, "TOPRIGHT", 14, 0)
    detailsFrame:SetSize(detailsWidth, bodyHeight)

    detailsName = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormalLarge")
    detailsName:SetPoint("TOPLEFT", 0, -2)
    detailsName:SetWidth(detailsWidth)
    detailsName:SetHeight(44)
    detailsName:SetJustifyH("LEFT")
    detailsName:SetWordWrap(true)
    detailsName:SetText("Selecciona una montura")

    detailsRarity = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    detailsRarity:SetPoint("TOPLEFT", 0, -50)

    detailsMeta = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    detailsMeta:SetPoint("TOPLEFT", 0, -72)
    detailsMeta:SetWidth(detailsWidth)
    detailsMeta:SetHeight(38)
    detailsMeta:SetJustifyH("LEFT")
    detailsMeta:SetWordWrap(true)

    detailsPrice = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    detailsPrice:SetPoint("TOPLEFT", 0, -116)
    detailsPrice:SetWidth(detailsWidth)
    detailsPrice:SetJustifyH("LEFT")

    detailsReqTitle = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontNormal")
    detailsReqTitle:SetPoint("TOPLEFT", 0, -148)
    detailsReqTitle:SetText("Cómo desbloquearla")

    detailsReqText = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    detailsReqText:SetPoint("TOPLEFT", 0, -172)
    detailsReqText:SetWidth(detailsWidth)
    detailsReqText:SetHeight(140)
    detailsReqText:SetJustifyH("LEFT")
    detailsReqText:SetJustifyV("TOP")
    detailsReqText:SetWordWrap(true)
    detailsReqText:SetText("Pulsa una montura de la lista para ver su modelo y sus requisitos.")

    detailsStatus = detailsFrame:CreateFontString(nil, "OVERLAY", "GameFontHighlightSmall")
    detailsStatus:SetPoint("BOTTOMLEFT", 0, 34)
    detailsStatus:SetWidth(detailsWidth)
    detailsStatus:SetHeight(42)
    detailsStatus:SetJustifyH("LEFT")
    detailsStatus:SetJustifyV("BOTTOM")
    detailsStatus:SetWordWrap(true)

    buyButton = CreateFrame("Button", nil, detailsFrame, "UIPanelButtonTemplate")
    buyButton:SetSize(150, 24)
    buyButton:SetPoint("BOTTOMRIGHT", 0, 0)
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

-- Botón en el menú Escape.
local function EnsureGameMenuButton()
    if GameMenuButtonTienda or not GameMenuFrame then return end
    local quit = GameMenuButtonQuit
    if not quit then return end

    local button = CreateFrame("Button", "GameMenuButtonTienda", GameMenuFrame, "GameMenuButtonTemplate")
    button:SetText("Tienda")
    button:SetSize(quit:GetWidth(), quit:GetHeight())
    button:SetPoint("TOPLEFT", quit, "BOTTOMLEFT", 0, -4)
    button:SetScript("OnClick", function()
        if GameMenuFrame then GameMenuFrame:Hide() end
        OpenShop()
    end)

    local baseHeight = GameMenuFrame:GetHeight()
    local function ResizeGameMenu()
        if GameMenuFrame and GameMenuButtonTienda then
            GameMenuFrame:SetHeight(baseHeight + button:GetHeight() + 6)
        end
    end
    GameMenuFrame:HookScript("OnShow", ResizeGameMenu)
    if GameMenuFrame:IsShown() then ResizeGameMenu() end
end

if GameMenuFrame then
    GameMenuFrame:HookScript("OnShow", EnsureGameMenuButton)
    EnsureGameMenuButton()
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
    DEFAULT_CHAT_FRAME:AddMessage(string.format(
        "|cffffd700Tienda diag:|r catalogo=%d filas=%d visibles=%d estado=%d marco=%d scroll=%d contenido=%d modelo=%s error3D=%s",
        #CATALOG, #rows, #visibleIndices, stateString and #stateString or 0,
        frameHeight, scrollHeight, contentHeight,
        previewModel and previewModel:IsShown() and "visible" or "oculto",
        lastPreviewError or "ninguno"))
end
