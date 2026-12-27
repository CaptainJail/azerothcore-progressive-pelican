/*
 * Forge of Azeroth - launcher auction worker.
 * Runs on the world thread. The Rust API only writes intents; this module
 * validates against live AuctionHouseMgr state and commits money/mails/audit
 * through the core's own auction and mail primitives.
 */
#include "AuctionHouseMgr.h"
#include "AuctionHouseSearcher.h"
#include "DBCStores.h"
#include "DatabaseEnv.h"
#include "GameTime.h"
#include "Log.h"
#include "ObjectAccessor.h"
#include "ScriptMgr.h"
#include "World.h"

#include <chrono>
#include <cstdlib>
#include <functional>
#include <memory>
#include <string>
#include <thread>

namespace
{
constexpr uint32 FORJA_MARKET_POLL_MS = 500;
constexpr uint32 FORJA_MARKET_LEASE_SECONDS = 60;
constexpr uint8 FORJA_MARKET_MAX_ATTEMPTS = 3;
constexpr uint8 HOUSE_ALLIANCE = 2;
constexpr uint8 HOUSE_HORDE = 6;
constexpr uint8 HOUSE_NEUTRAL = 7;
constexpr uint32 FORJA_MAX_COPPER = 2147483647u;

struct MarketCommand
{
    uint64 id = 0;
    uint32 accountId = 0;
    uint32 guid = 0;
    std::string action;
    uint32 auctionId = 0;
    uint8 houseId = 0;
    uint64 amount = 0;
    uint64 expectedBid = 0;
    uint64 expectedBuyout = 0;
    uint8 attempts = 0;
};

struct Actor
{
    uint32 accountId = 0;
    uint32 race = 0;
    uint32 money = 0;
};

// La conexión síncrona de DirectCommitTransaction aborta con los prepared
// statements que usan MailDraft/las funciones nativas. La transacción se
// confirma en el pool asíncrono y su callback se atiende en el hilo del mundo.
std::unique_ptr<TransactionCallback> g_pendingTransaction;
std::function<void(bool)> g_pendingDone;
bool g_pendingBusy = false;
bool g_pendingSlowLogged = false;
std::chrono::steady_clock::time_point g_pendingSince;
AuctionHouseObject* g_reservedHouse = nullptr;
uint32 g_reservedAuctionId = 0;

void ReleaseReservation()
{
    if (g_reservedHouse && g_reservedAuctionId)
        g_reservedHouse->ReleaseAuctionReservation(g_reservedAuctionId);
    g_reservedHouse = nullptr;
    g_reservedAuctionId = 0;
    g_pendingSlowLogged = false;
}

void PollPendingTransaction()
{
    if (!g_pendingTransaction)
        return;
    if (!g_pendingSlowLogged &&
        std::chrono::steady_clock::now() - g_pendingSince > std::chrono::seconds(5))
    {
        g_pendingSlowLogged = true;
        LOG_ERROR("module.forja.market", "La transaccion de la reserva {} sigue pendiente tras 5 segundos; no se libera la subasta.", g_reservedAuctionId);
    }
    if (g_pendingTransaction->InvokeIfReady())
    {
        g_pendingTransaction.reset();
    }
}

bool AccountAllowed(uint32 accountId)
{
    QueryResult result = CharacterDatabase.Query(
        "SELECT 1 FROM market_write_allowlist WHERE account_id={} AND enabled=1 LIMIT 1", accountId);
    return result && result->GetRowCount() > 0;
}

std::string Quote(const std::string& value)
{
    std::string out = value;
    CharacterDatabase.EscapeString(out);
    return "'" + out + "'";
}

void FailCommand(uint64 id, std::string const& code, std::string const& message)
{
    CharacterDatabase.DirectExecute(
        "UPDATE market_auction_commands SET status='failed', error_code={}, error_message={}, finished_at=NOW(3) "
        "WHERE id={} AND status='processing'",
        Quote(code), Quote(message), id);
    LOG_WARN("module.forja.market", "Command {} failed: {}", id, code);
}

bool ReadActor(uint32 guid, Actor& actor)
{
    QueryResult result = CharacterDatabase.Query(
        "SELECT account, CAST(race AS UNSIGNED), money FROM characters WHERE guid={} LIMIT 1", guid);
    if (!result || result->GetRowCount() == 0)
        return false;
    Field* fields = result->Fetch();
    actor.accountId = static_cast<uint32>(fields[0].Get<uint64>());
    actor.race = static_cast<uint32>(fields[1].Get<uint64>());
    actor.money = static_cast<uint32>(fields[2].Get<uint64>());
    return true;
}

bool MayUseHouse(Actor const& actor, uint8 houseId)
{
    if (houseId == HOUSE_NEUTRAL)
        return true;
    if (sWorld->getBoolConfig(CONFIG_ALLOW_TWO_SIDE_INTERACTION_AUCTION))
        return false;
    ChrRacesEntry const* race = sChrRacesStore.LookupEntry(actor.race);
    if (!race)
        return false;
    if (houseId == HOUSE_ALLIANCE)
        return race->TeamID == 7 || race->TeamID == 11; // Alliance / Pandaren neutral team in this fork.
    if (houseId == HOUSE_HORDE)
        return race->TeamID == 1;
    return false;
}

bool AuctionStillCurrent(AuctionEntry const* auction, time_t now)
{
    return auction && auction->expire_time > now;
}

void AuditAppend(CharacterDatabaseTransaction const& trans, MarketCommand const& cmd,
    std::string const& eventType, AuctionEntry const* auction, uint64 previousBid)
{
    trans->Append(
        "INSERT INTO market_auction_events "
        "(command_id,auction_id,event_type,actor_guid,previous_bidder_guid,amount_copper,previous_bid_copper,seller_guid) "
        "VALUES ({}, {}, {}, {}, {}, {}, {}, {})",
        cmd.id, cmd.auctionId, Quote(eventType), cmd.guid, auction->bidder.GetCounter(),
        cmd.amount, previousBid, auction->owner.GetCounter());
}

void CompleteAppend(CharacterDatabaseTransaction const& trans, MarketCommand const& cmd)
{
    trans->Append(
        "UPDATE market_auction_commands SET status='completed', error_code=NULL, error_message=NULL, "
        "result_bidder_guid={}, result_bid_copper={}, finished_at=NOW(3) WHERE id={} AND status='processing'",
        cmd.guid, cmd.amount, cmd.id);
}

bool ConfirmedCompleted(uint64 id)
{
    for (uint32 i = 0; i < 3; ++i)
    {
        QueryResult result = CharacterDatabase.Query(
            "SELECT status FROM market_auction_commands WHERE id={} LIMIT 1", id);
        if (result && result->GetRowCount() > 0)
        {
            if (result->Fetch()[0].Get<std::string>() == "completed")
                return true;
        }
    }
    return false;
}

bool ProcessBid(MarketCommand const& cmd, Actor const& actor, AuctionEntry* auction,
    AuctionHouseObject* house, uint32 price)
{
    uint32 const oldBid = auction->bid;
    ObjectGuid const oldBidder = auction->bidder;
    bool const sameBidder = !oldBidder.IsEmpty() && oldBidder == ObjectGuid::Create<HighGuid::Player>(cmd.guid);
    uint64 const cost = sameBidder ? uint64(price) - oldBid : uint64(price);

    if (cost == 0 || cost > actor.money)
    {
        FailCommand(cmd.id, "INSUFFICIENT_FUNDS", "No hay oro suficiente en el personaje.");
        return false;
    }
    if (!house->TryReserveAuction(cmd.auctionId))
    {
        FailCommand(cmd.id, "AUCTION_BUSY", "La subasta ya tiene una operacion en curso.");
        return false;
    }
    g_reservedHouse = house;
    g_reservedAuctionId = cmd.auctionId;

    CharacterDatabaseTransaction trans = CharacterDatabase.BeginTransaction();
    if (!oldBidder.IsEmpty() && !sameBidder)
        sAuctionMgr->SendAuctionOutbiddedMail(auction, price, nullptr, trans);

    trans->Append("CALL forja_market_debit({}, {}, {})", cmd.guid, actor.accountId, cost);
    trans->Append("UPDATE auctionhouse SET buyguid={}, lastbid={} WHERE id={}",
        cmd.guid, price, cmd.auctionId);
    AuditAppend(trans, cmd, "bid", auction, oldBid);
    CompleteAppend(trans, cmd);
    g_pendingBusy = true;
    g_pendingDone = [cmd, auction, oldBidder, oldBid, price, cost](bool ok)
    {
        if (ok)
        {
            // Inyección de fallo exclusiva de pruebas de staging. En producción
            // la variable no existe y el valor es cero.
            if (char const* pause = std::getenv("FORJA_MARKET_TEST_PAUSE_AFTER_COMMIT_MS"))
            {
                long const milliseconds = std::strtol(pause, nullptr, 10);
                if (milliseconds > 0 && milliseconds <= 60000)
                {
                    LOG_WARN("module.forja.market", "TEST_PAUSE_AFTER_COMMIT command {} ms {}: transaccion confirmada; retrasando callback.", cmd.id, milliseconds);
                    std::this_thread::sleep_for(std::chrono::milliseconds(milliseconds));
                    LOG_WARN("module.forja.market", "TEST_PAUSE_AFTER_COMMIT command {} finalizado.", cmd.id);
                }
            }
            // La entrada viva solo cambia después de confirmar la transacción.
            auction->bidder = ObjectGuid::Create<HighGuid::Player>(cmd.guid);
            auction->bid = price;
            sAuctionMgr->GetAuctionHouseSearcher()->UpdateBid(auction);
            LOG_INFO("module.forja.market", "Command {}: auction {} bid {} copper by character {} confirmed (cost {}, old bidder {}).",
                cmd.id, cmd.auctionId, price, cmd.guid, cost, oldBidder.GetCounter());
        }
        else
        {
            auction->bidder = oldBidder;
            auction->bid = oldBid;
            LOG_ERROR("module.forja.market", "Bid command {} rolled back by async database; live auction was never changed.", cmd.id);
        }
        ReleaseReservation();
        g_pendingBusy = false;
    };
    g_pendingTransaction = std::make_unique<TransactionCallback>(CharacterDatabase.AsyncCommitTransaction(trans));
    g_pendingTransaction->AfterComplete(g_pendingDone);
    g_pendingSince = std::chrono::steady_clock::now();
    LOG_INFO("module.forja.market", "Bid command {}: async transaction scheduled (debit {} copper).", cmd.id, cost);
    return true;
}

bool ProcessBuyout(MarketCommand const& cmd, Actor const& actor, AuctionEntry* auction,
    AuctionHouseObject* house)
{
    uint32 const buyout = auction->buyout;
    if (!buyout || cmd.amount != buyout)
    {
        FailCommand(cmd.id, "BUYOUT_CHANGED", "El precio de compra inmediata cambio.");
        return false;
    }
    ObjectGuid const oldBidder = auction->bidder;
    uint32 const oldBid = auction->bid;
    bool const sameBidder = !oldBidder.IsEmpty() && oldBidder == ObjectGuid::Create<HighGuid::Player>(cmd.guid);
    uint64 const cost = sameBidder ? uint64(buyout) - oldBid : uint64(buyout);
    if (cost == 0 || cost > actor.money)
    {
        FailCommand(cmd.id, "INSUFFICIENT_FUNDS", "No hay oro suficiente en el personaje.");
        return false;
    }
    if (!house->TryReserveAuction(cmd.auctionId))
    {
        FailCommand(cmd.id, "AUCTION_BUSY", "La subasta ya tiene una operacion en curso.");
        return false;
    }
    g_reservedHouse = house;
    g_reservedAuctionId = cmd.auctionId;

    CharacterDatabaseTransaction trans = CharacterDatabase.BeginTransaction();
    if (!oldBidder.IsEmpty() && !sameBidder)
        sAuctionMgr->SendAuctionOutbiddedMail(auction, buyout, nullptr, trans);

    // Los constructores de correo leen el estado posterior a la compra. Se
    // usan sobre una copia sombra: la subasta viva permanece intacta y
    // reservada hasta que MySQL confirme.
    AuctionEntry shadow = *auction;
    shadow.bidder = ObjectGuid::Create<HighGuid::Player>(cmd.guid);
    shadow.bid = buyout;
    sAuctionMgr->SendAuctionSalePendingMail(&shadow, trans);
    sAuctionMgr->SendAuctionSuccessfulMail(&shadow, trans);
    sAuctionMgr->SendAuctionWonMail(&shadow, trans);
    shadow.DeleteFromDB(trans);

    trans->Append("CALL forja_market_debit({}, {}, {})", cmd.guid, actor.accountId, cost);
    AuditAppend(trans, cmd, "buyout", auction, oldBid);
    CompleteAppend(trans, cmd);
    ObjectGuid const itemGuid = auction->item_guid;
    g_pendingBusy = true;
    g_pendingDone = [cmd, auction, house, oldBidder, oldBid, buyout, cost, itemGuid](bool ok)
    {
        if (ok)
        {
            LOG_INFO("module.forja.market", "Command {}: auction {} bought out for {} copper by character {} confirmed (cost {}).",
                cmd.id, cmd.auctionId, buyout, cmd.guid, cost);
            sAuctionMgr->RemoveAItem(itemGuid, false);
            house->RemoveAuction(auction);
        }
        else
        {
            LOG_ERROR("module.forja.market", "Buyout command {} rolled back by async database; live auction was never changed.", cmd.id);
        }
        ReleaseReservation();
        g_pendingBusy = false;
    };
    g_pendingTransaction = std::make_unique<TransactionCallback>(CharacterDatabase.AsyncCommitTransaction(trans));
    g_pendingTransaction->AfterComplete(g_pendingDone);
    g_pendingSince = std::chrono::steady_clock::now();
    LOG_INFO("module.forja.market", "Buyout command {}: async transaction scheduled.", cmd.id);
    return true;
}

void ProcessCommand(MarketCommand const& cmd)
{
    if (cmd.houseId != HOUSE_ALLIANCE && cmd.houseId != HOUSE_HORDE && cmd.houseId != HOUSE_NEUTRAL)
    {
        FailCommand(cmd.id, "INVALID_HOUSE", "Casa de subastas invalida.");
        return;
    }
    if (!cmd.amount || cmd.amount > FORJA_MAX_COPPER)
    {
        FailCommand(cmd.id, "INVALID_AMOUNT", "Importe de cobre invalido.");
        return;
    }
    if (cmd.action != "bid" && cmd.action != "buyout")
    {
        FailCommand(cmd.id, "UNSUPPORTED_ACTION", "La primera version solo admite pujar y comprar inmediatamente.");
        return;
    }
    if (!AccountAllowed(cmd.accountId))
    {
        FailCommand(cmd.id, "ACCOUNT_NOT_ALLOWED", "Las operaciones desde el launcher no estan habilitadas para esta cuenta.");
        return;
    }

    ObjectGuid const actorGuid = ObjectGuid::Create<HighGuid::Player>(cmd.guid);
    if (ObjectAccessor::FindConnectedPlayer(actorGuid))
    {
        FailCommand(cmd.id, "CHARACTER_MUST_BE_OFFLINE", "Cierra el juego con el personaje que va a pujar o comprar.");
        return;
    }
    Actor actor;
    if (!ReadActor(cmd.guid, actor) || actor.accountId != cmd.accountId)
    {
        FailCommand(cmd.id, "CHARACTER_NOT_OWNED", "El personaje ya no pertenece a la cuenta.");
        return;
    }
    if (!MayUseHouse(actor, cmd.houseId))
    {
        FailCommand(cmd.id, "HOUSE_NOT_AVAILABLE", "Tu personaje no puede usar esa casa de subastas.");
        return;
    }

    AuctionHouseObject* house = sAuctionMgr->GetAuctionsMapByHouseId(static_cast<AuctionHouseId>(cmd.houseId));
    AuctionEntry* auction = house ? house->GetAuction(cmd.auctionId) : nullptr;
    if (!AuctionStillCurrent(auction, GameTime::GetGameTime().count()))
    {
        FailCommand(cmd.id, "AUCTION_NOT_FOUND", "La subasta ya no existe o ha caducado.");
        return;
    }
    if (auction->owner == actorGuid)
    {
        FailCommand(cmd.id, "CANNOT_BID_OWN_AUCTION", "No puedes pujar por una subasta de tu personaje.");
        return;
    }
    Actor owner;
    if (ReadActor(auction->owner.GetCounter(), owner) && owner.accountId == actor.accountId)
    {
        FailCommand(cmd.id, "CANNOT_BID_OWN_AUCTION", "No puedes pujar por subastas de otro personaje de tu cuenta.");
        return;
    }
    // The read model shows startbid while there are no bids; native bid is 0.
    uint64 const displayedBid = auction->bid ? auction->bid : auction->startbid;
    if (cmd.expectedBid != displayedBid || cmd.expectedBuyout != auction->buyout)
    {
        FailCommand(cmd.id, "STALE_AUCTION", "La subasta cambio; actualiza el catalogo antes de volver a intentarlo.");
        return;
    }
    if (cmd.action == "buyout" && !auction->buyout)
    {
        FailCommand(cmd.id, "BUYOUT_UNAVAILABLE", "Esta subasta no tiene compra inmediata.");
        return;
    }

    uint32 const price = static_cast<uint32>(cmd.amount);
    bool const wantsBuyout = cmd.action == "buyout" || (auction->buyout && price >= auction->buyout);
    if (!wantsBuyout)
    {
        if (price < auction->startbid || price <= auction->bid)
        {
            FailCommand(cmd.id, "BID_TOO_LOW", "La puja debe superar la puja actual y el precio inicial.");
            return;
        }
        uint64 const next = uint64(auction->bid) + AuctionEntry::CalculateAuctionOutBid(auction->bid);
        if (next > FORJA_MAX_COPPER || price < next)
        {
            FailCommand(cmd.id, "BID_INCREMENT", "La puja no alcanza el incremento minimo.");
            return;
        }
        ProcessBid(cmd, actor, auction, house, price);
        return;
    }
    if (!auction->buyout || price != auction->buyout)
    {
        FailCommand(cmd.id, "BUYOUT_CHANGED", "El precio de compra inmediata cambio; actualiza el catalogo.");
        return;
    }
    ProcessBuyout(cmd, actor, auction, house);
}

bool ReadNextCommand(MarketCommand& cmd)
{
    QueryResult result = CharacterDatabase.Query(
        "SELECT id,account_id,character_guid,action,auction_id,house_id,amount_copper,"
        "expected_current_bid,expected_buyout,attempts FROM market_auction_commands "
        "WHERE status='pending' AND available_at<=NOW(3) ORDER BY id LIMIT 1");
    if (!result || result->GetRowCount() == 0)
        return false;
    Field* f = result->Fetch();
    cmd.id = f[0].Get<uint64>();
    cmd.accountId = static_cast<uint32>(f[1].Get<uint64>());
    cmd.guid = static_cast<uint32>(f[2].Get<uint64>());
    cmd.action = f[3].Get<std::string>();
    cmd.auctionId = static_cast<uint32>(f[4].Get<uint64>());
    cmd.houseId = static_cast<uint8>(f[5].Get<uint64>());
    cmd.amount = f[6].Get<uint64>();
    cmd.expectedBid = f[7].Get<uint64>();
    cmd.expectedBuyout = f[8].Get<uint64>();
    cmd.attempts = static_cast<uint8>(f[9].Get<uint64>());

    CharacterDatabase.DirectExecute(
        "UPDATE market_auction_commands SET status='processing', claimed_at=NOW(3), attempts=attempts+1 "
        "WHERE id={} AND status='pending'", cmd.id);
    QueryResult claimed = CharacterDatabase.Query(
        "SELECT status,attempts FROM market_auction_commands WHERE id={} LIMIT 1", cmd.id);
    if (!claimed || claimed->GetRowCount() == 0)
        return false;
    Field* c = claimed->Fetch();
    if (c[0].Get<std::string>() != "processing")
        return false;
    cmd.attempts = static_cast<uint8>(c[1].Get<uint64>());
    return true;
}

void RecoverAbandonedCommands()
{
    // A committed command already has status='completed', so only rolled back
    // or interrupted work matches this recovery predicate.
    CharacterDatabase.DirectExecute(
        "UPDATE market_auction_commands SET status=IF(attempts>= {}, 'failed', 'pending'), "
        "error_code=IF(attempts>= {}, 'RETRY_EXHAUSTED', error_code), "
        "error_message=IF(attempts>= {}, 'No se pudo confirmar la operacion tras varios intentos.', error_message), "
        "finished_at=IF(attempts>= {}, NOW(3), finished_at), claimed_at=NULL "
        "WHERE status='processing' AND claimed_at < DATE_SUB(NOW(3), INTERVAL {} SECOND)",
        FORJA_MARKET_MAX_ATTEMPTS, FORJA_MARKET_MAX_ATTEMPTS, FORJA_MARKET_MAX_ATTEMPTS,
        FORJA_MARKET_MAX_ATTEMPTS, FORJA_MARKET_LEASE_SECONDS);
}
}

class ForjaMarketWorldScript : public WorldScript
{
public:
    ForjaMarketWorldScript() : WorldScript("ForjaMarketWorldScript", { WORLDHOOK_ON_STARTUP, WORLDHOOK_ON_UPDATE, WORLDHOOK_ON_SHUTDOWN }) { }

    void OnStartup() override
    {
        LOG_INFO("module.forja.market", "Forja Market worker cargado. Las escrituras solo se procesan si market_runtime_settings.write_enabled=1.");
    }

    void OnShutdown() override
    {
        ReleaseReservation();
        _timer = 0;
    }

    void OnUpdate(uint32 diff) override
    {
        try
        {
            PollPendingTransaction();
            Tick(diff);
        }
        catch (std::exception const& ex)
        {
            ReleaseReservation();
            g_pendingBusy = false;
            LOG_ERROR("module.forja.market", "Unhandled worker cycle exception: {}", ex.what());
        }
        catch (...)
        {
            ReleaseReservation();
            g_pendingBusy = false;
            LOG_ERROR("module.forja.market", "Unhandled non-standard worker cycle exception.");
        }
    }

    void Tick(uint32 diff)
    {
        ++_ticks;
        if (!_sawUpdate)
        {
            _sawUpdate = true;
            LOG_INFO("module.forja.market", "OnUpdate activo: el hilo del mundo alcanzo el trabajador.");
        }
        auto const now = std::chrono::steady_clock::now();
        if (!_lastHeartbeat.time_since_epoch().count() ||
            now - _lastHeartbeat > std::chrono::seconds(30))
        {
            _lastHeartbeat = now;
            LOG_INFO("module.forja.market", "Latido worker ticks={} timer={} busy={} enabled={}",
                _ticks, _timer, g_pendingBusy ? 1 : 0, _lastEnabled);
        }
        if (_timer > FORJA_MARKET_POLL_MS)
            _timer = 0;
        _timer += diff;
        if (_timer < FORJA_MARKET_POLL_MS || g_pendingBusy)
            return;
        _timer = 0;

        QueryResult enabled = CharacterDatabase.Query("SELECT write_enabled FROM market_runtime_settings WHERE id=1 LIMIT 1");
        uint32 writeEnabled = 0;
        if (enabled && enabled->GetRowCount() > 0)
            writeEnabled = static_cast<uint32>(enabled->Fetch()[0].Get<uint64>());
        _lastEnabled = writeEnabled;
        if (writeEnabled != 1)
        {
            if (!_reportedDisabled)
            {
                _reportedDisabled = true;
                LOG_INFO("module.forja.market", "Cola observada deshabilitada (write_enabled={}); el trabajador no reclama ordenes.", writeEnabled);
            }
            return;
        }
        _reportedDisabled = false;
        LOG_INFO("module.forja.market", "Escrituras observadas habilitadas; iniciando recuperacion y lectura.");

        try
        {
            RecoverAbandonedCommands();
            LOG_INFO("module.forja.market", "Recuperacion completada; leyendo siguiente orden.");
            MarketCommand cmd;
            if (ReadNextCommand(cmd))
            {
                LOG_INFO("module.forja.market", "Orden {} reclamada; procesando accion {} sobre subasta {}.", cmd.id, cmd.action, cmd.auctionId);
                ProcessCommand(cmd);
            }
            else
                LOG_INFO("module.forja.market", "No habia orden pendiente o no se pudo reclamar.");
        }
        catch (std::exception const& ex)
        {
            LOG_ERROR("module.forja.market", "Unexpected worker exception: {}", ex.what());
        }
        catch (...)
        {
            LOG_ERROR("module.forja.market", "Unexpected non-standard worker exception.");
        }
    }

private:
    uint32 _timer = 0;
    bool _sawUpdate = false;
    bool _reportedDisabled = false;
    uint32 _ticks = 0;
    uint32 _lastEnabled = 0;
    std::chrono::steady_clock::time_point _lastHeartbeat;
};

void Addmod_forja_marketScripts()
{
    new ForjaMarketWorldScript();
}
