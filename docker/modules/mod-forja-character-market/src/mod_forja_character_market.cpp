/*
 * Forge of Azeroth - trabajador del mercado de personajes.
 *
 * La API Rust solo encola intenciones. Este WorldScript reclama una orden en
 * el hilo del mundo y llama a la transaccion atomica
 * forja_character_market_execute. Un personaje publicado pasa a la cuenta de
 * custodia 0 dentro de la misma transaccion que crea la publicacion; por eso
 * no puede iniciar sesion mientras está en venta. Vender lo mueve a la cuenta
 * compradora y mueve FOC en esa misma transaccion. Cancelar lo devuelve al
 * vendedor. Si el proceso cae antes del COMMIT, MySQL revierte todo y la orden
 * se reintenta; si cae despues, la orden ya figura completed y no se repite.
 */
#include "Cache/CharacterCache.h"
#include "DatabaseEnv.h"
#include "Log.h"
#include "ObjectAccessor.h"
#include "ScriptMgr.h"

#include <chrono>

namespace
{
constexpr uint32 FORJA_CHARACTER_MARKET_POLL_MS = 500;
constexpr uint32 FORJA_CHARACTER_MARKET_LEASE_SECONDS = 60;
constexpr uint8 FORJA_CHARACTER_MARKET_MAX_ATTEMPTS = 3;

struct CharacterMarketCommand
{
    uint64 id = 0;
    uint32 accountId = 0;
    uint32 characterGuid = 0;
    uint64 listingId = 0;
    std::string action;
};

bool ReadNextCommand(CharacterMarketCommand& cmd)
{
    QueryResult next = CharacterDatabase.Query(
        "SELECT id,account_id,character_guid,action,COALESCE(listing_id,0) "
        "FROM character_market_commands WHERE status='pending' ORDER BY id LIMIT 1");
    if (!next || next->GetRowCount() == 0)
        return false;
    Field* f = next->Fetch();
    cmd.id = f[0].Get<uint64>();
    cmd.accountId = f[1].Get<uint32>();
    cmd.characterGuid = f[2].Get<uint32>();
    cmd.action = f[3].Get<std::string>();
    cmd.listingId = f[4].Get<uint64>();

    CharacterDatabase.DirectExecute(
        "UPDATE character_market_commands SET status='processing', claimed_at=NOW(3), attempts=attempts+1 "
        "WHERE id={} AND status='pending'", cmd.id);
    QueryResult claimed = CharacterDatabase.Query(
        "SELECT status FROM character_market_commands WHERE id={} LIMIT 1", cmd.id);
    return claimed && claimed->GetRowCount() > 0 &&
        claimed->Fetch()[0].Get<std::string>() == "processing";
}

void RecoverAbandonedCommands()
{
    // Una transaccion confirmada deja el recibo completed. Solo processing
    // puede ser un intento interrumpido cuyo trabajo revirtio por completo.
    CharacterDatabase.DirectExecute(
        "UPDATE character_market_commands SET status=IF(attempts>={0},'failed','pending'), "
        "result_code=IF(attempts>={0},'RETRY_EXHAUSTED',result_code), "
        "result_message=IF(attempts>={0},'No se pudo confirmar la operacion tras varios intentos.',result_message), "
        "finished_at=IF(attempts>={0},NOW(3),finished_at), claimed_at=NULL "
        "WHERE status='processing' AND claimed_at<DATE_SUB(NOW(3),INTERVAL {1} SECOND)",
        FORJA_CHARACTER_MARKET_MAX_ATTEMPTS, FORJA_CHARACTER_MARKET_LEASE_SECONDS);
}

void FailBeforeTransaction(CharacterMarketCommand const& cmd)
{
    CharacterDatabase.DirectExecute(
        "UPDATE character_market_commands SET status='failed', result_code='CHARACTER_ONLINE', "
        "result_message='El personaje debe estar desconectado para esta operacion.', finished_at=NOW(3) "
        "WHERE id={} AND status='processing'", cmd.id);
}

void RefreshCharacterOwner(CharacterMarketCommand const& cmd)
{
    QueryResult result = CharacterDatabase.Query(
        "SELECT status FROM character_market_commands WHERE id={} LIMIT 1", cmd.id);
    if (!result || result->GetRowCount() == 0 || result->Fetch()[0].Get<std::string>() != "completed")
        return;
    ObjectGuid guid = ObjectGuid::Create<HighGuid::Player>(cmd.characterGuid);
    if (!sCharacterCache->GetCharacterAccountIdByGuid(guid) && cmd.action == "create")
        return;
    // create deja al personaje en custodia; cancel y buy lo entregan al actor.
    uint32 owner = cmd.action == "create" ? 0 : cmd.accountId;
    sCharacterCache->UpdateCharacterAccountId(guid, owner);
}

class ForjaCharacterMarketWorldScript : public WorldScript
{
public:
    ForjaCharacterMarketWorldScript() : WorldScript("ForjaCharacterMarketWorldScript",
        { WORLDHOOK_ON_STARTUP, WORLDHOOK_ON_UPDATE, WORLDHOOK_ON_SHUTDOWN }) { }

    void OnStartup() override
    {
        LOG_INFO("module.forja.character-market",
            "Mercado de personajes cargado. Solo ejecuta ordenes encoladas; no se habilita por si solo.");
    }

    void OnShutdown() override
    {
        _timer = 0;
    }

    void OnUpdate(uint32 diff) override
    {
        try
        {
            ++_ticks;
            auto const now = std::chrono::steady_clock::now();
            if (!_lastHeartbeat.time_since_epoch().count() ||
                now - _lastHeartbeat > std::chrono::seconds(30))
            {
                _lastHeartbeat = now;
                LOG_INFO("module.forja.character-market", "Latido worker ticks={} timer={}",
                    _ticks, _timer);
            }
            _timer += diff;
            if (_timer < FORJA_CHARACTER_MARKET_POLL_MS)
                return;
            _timer = 0;
            RecoverAbandonedCommands();
            CharacterMarketCommand cmd;
            if (!ReadNextCommand(cmd))
                return;

            // OnUpdate y el login/cierre de sesiones se serializan en el hilo
            // del mundo. La comprobacion en memoria se complementa con
            // characters.online=0 y los bloqueos de fila dentro del PROCEDURE.
            if (ObjectAccessor::FindConnectedPlayer(ObjectGuid::Create<HighGuid::Player>(cmd.characterGuid)))
            {
                FailBeforeTransaction(cmd);
                return;
            }

            CharacterDatabase.Query("CALL forja_character_market_execute({})", cmd.id);
            RefreshCharacterOwner(cmd);
            LOG_INFO("module.forja.character-market",
                "Orden {} action={} listing={} personaje={} procesada; resultado persistido por la transaccion.",
                cmd.id, cmd.action, cmd.listingId, cmd.characterGuid);
        }
        catch (std::exception const& ex)
        {
            LOG_ERROR("module.forja.character-market", "Excepcion en el trabajador: {}", ex.what());
        }
        catch (...)
        {
            LOG_ERROR("module.forja.character-market", "Excepcion no estandar en el trabajador.");
        }
    }

private:
    uint32 _timer = 0;
    uint32 _ticks = 0;
    std::chrono::steady_clock::time_point _lastHeartbeat;
};
}

void Addmod_forja_character_marketScripts()
{
    new ForjaCharacterMarketWorldScript();
}
