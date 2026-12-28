import { useCallback, useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, LoaderCircle, MessageCircle, Send, Users, X } from "lucide-react";
import type { CharacterSummary, FriendMessage, FriendSummary } from "../../types";
import { getFriendMessages, getFriends, sendFriendMessage } from "../../api";
import { errorMessage } from "../../utils/format";

interface FriendsDockProps {
  apiUrl: string;
  token: string;
  character: CharacterSummary | null;
}

function messageTime(unixSeconds: number): string {
  try {
    return new Date(unixSeconds * 1000).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

/** Panel lateral de amigos de WoW y mensajes desde el launcher. */
export function FriendsDock({ apiUrl, token, character }: FriendsDockProps) {
  const [open, setOpen] = useState(() => {
    const stored = localStorage.getItem("forja.friendsOpen");
    if (stored !== null) return stored !== "0";
    return typeof window === "undefined" ? true : !window.matchMedia("(max-width: 980px)").matches;
  });
  const [friends, setFriends] = useState<FriendSummary[]>([]);
  const [selectedGuid, setSelectedGuid] = useState<number | null>(null);
  const [messages, setMessages] = useState<FriendMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  // Depender solo del guid evita reiniciar los sondeos cada vez que el objeto character cambia de identidad.
  const characterGuid = character?.guid ?? null;

  const toggle = () => {
    setOpen((current) => {
      const next = !current;
      localStorage.setItem("forja.friendsOpen", next ? "1" : "0");
      return next;
    });
  };

  const loadFriends = useCallback(async () => {
    if (characterGuid === null) {
      setFriends([]);
      setSelectedGuid(null);
      return;
    }
    setLoading(true);
    try {
      const list = await getFriends(apiUrl, token, characterGuid);
      setFriends(list);
      setError(null);
      setSelectedGuid((current) => {
        if (current !== null && list.some((friend) => friend.guid === current)) return current;
        return list.find((friend) => friend.online)?.guid ?? list[0]?.guid ?? null;
      });
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, [apiUrl, token, characterGuid]);

  const loadMessages = useCallback(async () => {
    if (characterGuid === null || selectedGuid === null) {
      setMessages([]);
      return;
    }
    setMessagesLoading(true);
    try {
      const list = await getFriendMessages(apiUrl, token, characterGuid, selectedGuid);
      setMessages(list);
      setError(null);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setMessagesLoading(false);
    }
  }, [apiUrl, token, characterGuid, selectedGuid]);

  useEffect(() => {
    void loadFriends();
    if (characterGuid === null) return;
    const timer = window.setInterval(() => { if (open && document.visibilityState === "visible") void loadFriends(); }, 8000);
    return () => window.clearInterval(timer);
  }, [loadFriends, characterGuid, open]);

  useEffect(() => {
    setMessages([]);
    setMessagesLoading(false);
    setDraft("");
  }, [character?.guid, selectedGuid]);

  useEffect(() => {
    void loadMessages();
    if (characterGuid === null || selectedGuid === null) return;
    const timer = window.setInterval(() => { if (open && document.visibilityState === "visible") void loadMessages(); }, 3000);
    return () => window.clearInterval(timer);
  }, [loadMessages, characterGuid, selectedGuid, open]);

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!character || selectedGuid === null || sending) return;
    const text = draft.trim();
    if (!text) return;
    setSending(true);
    setError(null);
    try {
      await sendFriendMessage(apiUrl, token, character.guid, selectedGuid, text);
      setDraft("");
      await loadMessages();
    } catch (sendError) {
      setError(errorMessage(sendError));
    } finally {
      setSending(false);
    }
  }

  const selectedFriend = friends.find((friend) => friend.guid === selectedGuid) ?? null;
  const onlineCount = friends.filter((friend) => friend.online).length;

  return (
    <aside className={`friends-dock${open ? " open" : ""}`} aria-label="Amigos de World of Warcraft">
      <button type="button" className="friends-toggle" onClick={toggle} aria-expanded={open} title={open ? "Ocultar amigos" : "Mostrar amigos"}>
        {open ? <X size={15} aria-hidden="true" /> : <Users size={16} aria-hidden="true" />}
        <span>{open ? "Ocultar" : "Amigos"}</span>
        {!open && friends.length > 0 && <em>{onlineCount > 0 ? onlineCount : friends.length}</em>}
      </button>
      {open && (
        <div className="friends-panel">
          <div className="friends-heading">
            <div>
              <p className="eyebrow">Comunidad</p>
              <h3><Users size={17} aria-hidden="true" /> Amigos</h3>
            </div>
            <span className="friends-count">{onlineCount} en línea · {friends.length}</span>
          </div>

          {!character ? (
            <p className="friends-empty">Selecciona un personaje en la barra superior para ver sus amigos de WoW.</p>
          ) : (
            <>
              <div className="friends-list" role="listbox" aria-label="Amigos del personaje">
                {loading && friends.length === 0 && <div className="friends-inline"><LoaderCircle size={15} className="spin" aria-hidden="true" /> Cargando amigos…</div>}
                {!loading && friends.length === 0 && <p className="friends-empty">No tienes amigos agregados en {character.name}.</p>}
                {friends.map((friend) => (
                  <button key={friend.guid} type="button" role="option" aria-selected={friend.guid === selectedGuid} className={`friend-row${friend.guid === selectedGuid ? " active" : ""}`} onClick={() => { setSelectedGuid(friend.guid); setMessages([]); }}>
                    <span className={`friend-presence${friend.online ? " online" : ""}`} aria-hidden="true" />
                    <span className="friend-row-copy">
                      <strong>{friend.name}</strong>
                      <small>Nv. {friend.level} · {friend.online ? "En línea" : "Desconectado"}{friend.note ? ` · ${friend.note}` : ""}</small>
                    </span>
                    {friend.online && <span className="friend-online-label">En juego</span>}
                  </button>
                ))}
              </div>

              {selectedFriend && (
                <div className="friends-conversation">
                  <div className="friends-conversation-head">
                    <MessageCircle size={15} aria-hidden="true" />
                    <strong>{selectedFriend.name}</strong>
                    <span className={selectedFriend.online ? "online" : ""}>{selectedFriend.online ? "En juego" : "Sin conexión"}</span>
                  </div>
                  <div className="friends-messages" aria-live="polite">
                    {messagesLoading && messages.length === 0 && <div className="friends-inline"><LoaderCircle size={14} className="spin" aria-hidden="true" /> Cargando mensajes…</div>}
                    {!messagesLoading && messages.length === 0 && <p className="friends-empty">Aún no hay mensajes con {selectedFriend.name}.</p>}
                    {messages.map((item) => {
                      const mine = item.fromGuid === character.guid;
                      const status = item.status === "delivered" ? "Entregado" : item.status === "failed" ? "No entregado" : "En cola";
                      return (
                        <div key={item.id} className={`friend-message${mine ? " mine" : ""}`}>
                          <p>{item.message}</p>
                          <small>{messageTime(item.createdAt)} · {status}</small>
                        </div>
                      );
                    })}
                  </div>
                  <form className="friends-compose" onSubmit={sendMessage}>
                    <textarea value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={`Mensaje para ${selectedFriend.name}…`} maxLength={240} rows={2} aria-label="Mensaje para el amigo" disabled={sending} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
                    <button type="submit" className="friends-send" disabled={sending || !draft.trim()} aria-label="Enviar mensaje" title="Enviar"><Send size={15} aria-hidden="true" /></button>
                  </form>
                  <p className="friends-hint">{selectedFriend.online ? "Se entregará ahora en el juego." : "Se entregará cuando el personaje se conecte al juego."}</p>
                </div>
              )}
            </>
          )}
          {error && <div className="friends-error" role="alert"><AlertTriangle size={14} aria-hidden="true" /><span>{error}</span></div>}
        </div>
      )}
    </aside>
  );
}
