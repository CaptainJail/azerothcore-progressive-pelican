-- Forge of Azeroth — puente de mensajes de amigos del launcher.
-- La API inserta mensajes pendientes en launcher_friend_messages (acore_characters).
-- ALE los entrega al personaje conectado como susurro del personaje emisor si ambos
-- están en línea; si el emisor no está conectado usa una notificación del servidor.
-- Los mensajes para destinatarios desconectados permanecen pendientes hasta que entren.

local PREFIX = "[ForjaAmigos]"
local POLL_MS = 1000
local BATCH = 10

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

local function findOnlinePlayer(guid)
    local ok, players = pcall(GetPlayersInWorld, 0, false)
    if not ok or not players then return nil end
    for _, player in ipairs(players) do
        if player:GetGUIDLow() == guid then return player end
    end
    return nil
end

local function sqlError(value)
    local text = tostring(value or ""):gsub("[\r\n]+", " ")
    if #text > 220 then text = text:sub(1, 220) end
    return text:gsub("'", "''")
end

local function cleanMessage(value)
    local text = tostring(value or ""):gsub("[\r\n]+", " ")
    if #text > 240 then text = text:sub(1, 240) end
    return text
end

local function markDelivered(id)
    CharDBExecute(string.format(
        "UPDATE launcher_friend_messages SET status='delivered', error=NULL, delivered_at=NOW() WHERE id=%d AND status='pending'", id))
end

local function markError(id, message)
    CharDBExecute(string.format(
        "UPDATE launcher_friend_messages SET status='failed', error='%s' WHERE id=%d AND status='pending'",
        sqlError(message), id))
    log("Mensaje #" .. id .. " falló: " .. tostring(message))
end

local function ProcessFriendMessages()
    local ok, result = pcall(CharDBQuery,
        "SELECT id, from_guid, from_name, to_guid, message FROM launcher_friend_messages " ..
        "WHERE status='pending' ORDER BY id LIMIT " .. BATCH)
    if not ok or not result then return end
    local messages = {}
    repeat
        messages[#messages + 1] = {
            id = getUInt(result, 0),
            fromGuid = getUInt(result, 1),
            fromName = getText(result, 2),
            toGuid = getUInt(result, 3),
            message = getText(result, 4),
        }
    until not result:NextRow()

    for _, item in ipairs(messages) do
        local receiver = findOnlinePlayer(item.toGuid)
        if receiver then
            local sender = findOnlinePlayer(item.fromGuid)
            local text = cleanMessage(item.message)
            local success, err = pcall(function()
                if sender and sender:GetGUIDLow() ~= receiver:GetGUIDLow() then
                    sender:Whisper(text, 0, receiver)
                else
                    receiver:SendNotification("[Forge Launcher] " .. tostring(item.fromName) .. ": " .. text)
                end
            end)
            if success then
                markDelivered(item.id)
            else
                markError(item.id, err)
            end
        end
    end
end

log("Puente de amigos cargado; sondeo cada " .. POLL_MS .. " ms.")
CreateLuaEvent(ProcessFriendMessages, POLL_MS, 0)
