USE forja_cm_stage_1425;
SET SESSION sql_mode='';

CREATE TABLE characters LIKE acore_characters.characters;
CREATE TABLE mail LIKE acore_characters.mail;
CREATE TABLE auctionhouse LIKE acore_characters.auctionhouse;
CREATE TABLE guild_member LIKE acore_characters.guild_member;
CREATE TABLE arena_team_member LIKE acore_characters.arena_team_member;
CREATE TABLE shop_orders LIKE acore_characters.shop_orders;
CREATE TABLE economy_operations LIKE acore_characters.economy_operations;
CREATE TABLE economy_settings LIKE acore_characters.economy_settings;
CREATE TABLE economy_wallets LIKE acore_characters.economy_wallets;
CREATE TABLE economy_ledger LIKE acore_characters.economy_ledger;

UPDATE character_market_runtime_settings
SET enabled=1,commission_bps=1000,min_price_foc_centi=100,max_price_foc_centi=1000000000,min_level=10,max_characters_per_account=10
WHERE id=1;
INSERT INTO economy_settings (id,enabled,name,buy_rate_copper,sell_rate_copper,min_foc_centi,max_foc_per_op_centi) VALUES (1,1,'FOC',10000,9000,100,1000000000);
INSERT INTO character_market_allowlist (account_id,enabled) VALUES (100,1),(101,1),(200,1);
INSERT INTO economy_wallets (account_id,foc_balance_centi,foc_reserved_centi) VALUES (100,10000,0),(101,1000,0),(200,100,0);
INSERT INTO characters (guid,account,name,race,class,gender,level,online) VALUES
 (5001,200,'Vendible',1,1,0,80,0),
 (5002,200,'ConCorreo',1,1,0,80,0),
 (5003,200,'Conectado',1,1,0,80,1),
 (5004,200,'Novato',1,1,0,5,0),
 (5006,200,'SaldoInsuficiente',1,1,0,80,0),
 (5007,200,'CompraPropia',1,1,0,80,0),
 (6001,100,'Comprador',1,1,0,80,0);
INSERT INTO mail (messageType,stationery,mailTemplateId,sender,receiver,subject,body,has_items,expire_time,deliver_time,money,cod,checked)
VALUES (0,41,0,5001,5002,'Prueba','',0,UNIX_TIMESTAMP()+86400,UNIX_TIMESTAMP(),0,0,0);

-- 1. Publicar: custodia 0, sin tocar FOC.
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,price_foc_centi,status) VALUES (200,'s-create-1',REPEAT('a',64),'create',5001,5000,'processing');
SET @create1=LAST_INSERT_ID();
CALL forja_character_market_execute(@create1);
SELECT CONCAT('T01 create=',c.result_code,' owner=',x.account,' listing=',l.status,' wallet200=',w.foc_balance_centi)
FROM character_market_commands c JOIN characters x ON x.guid=5001 JOIN economy_wallets w ON w.account_id=200 JOIN character_market_listings l ON l.id=c.listing_id WHERE c.id=@create1;

-- 2. Cancelar: devuelve al vendedor sin mover FOC.
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,listing_id,price_foc_centi,status) VALUES (200,'s-cancel-1',REPEAT('b',64),'cancel',5001,1,5000,'processing');
SET @cancel1=LAST_INSERT_ID();
CALL forja_character_market_execute(@cancel1);
SELECT CONCAT('T02 cancel=',c.result_code,' owner=',x.account,' listing=',l.status,' wallet200=',w.foc_balance_centi)
FROM character_market_commands c JOIN characters x ON x.guid=5001 JOIN economy_wallets w ON w.account_id=200 JOIN character_market_listings l ON l.id=1 WHERE c.id=@cancel1;

-- 3. Venta completa: cargo, comision, neto, propietario y asientos.
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,price_foc_centi,status) VALUES (200,'s-create-2',REPEAT('c',64),'create',5001,5000,'processing');
SET @create2=LAST_INSERT_ID();
CALL forja_character_market_execute(@create2);
SET @listing2=(SELECT listing_id FROM character_market_commands WHERE id=@create2);
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,listing_id,price_foc_centi,status) VALUES (100,'s-buy-1',REPEAT('d',64),'buy',5001,@listing2,5000,'processing');
SET @buy1=LAST_INSERT_ID();
CALL forja_character_market_execute(@buy1);
SELECT CONCAT('T03 buy=',c.result_code,' owner=',x.account,' listing=',l.status,' buyer=',bw.foc_balance_centi,' seller=',sw.foc_balance_centi,' saleFee=',s.fee_foc_centi,' net=',s.seller_net_foc_centi)
FROM character_market_commands c JOIN characters x ON x.guid=5001 JOIN character_market_listings l ON l.id=c.listing_id JOIN economy_wallets bw ON bw.account_id=100 JOIN economy_wallets sw ON sw.account_id=200 JOIN character_market_sales s ON s.command_id=c.id WHERE c.id=@buy1;
SELECT CONCAT('T04 ledger buyer=',CAST(SUM(CASE WHEN account_id=100 THEN foc_delta_centi ELSE 0 END) AS SIGNED),' seller=',CAST(SUM(CASE WHEN account_id=200 AND kind='character_sale_sell' THEN foc_delta_centi ELSE 0 END) AS SIGNED),' fee=',(SELECT fee_foc_centi FROM character_market_sales WHERE command_id=@buy1))
FROM economy_ledger WHERE ref_id=(SELECT id FROM character_market_sales WHERE command_id=@buy1);

-- 4. Repetir la llamada de un recibo completado no vuelve a mover nada.
CALL forja_character_market_execute(@buy1);
SELECT CONCAT('T05 repeatIdempotent buyer=',bw.foc_balance_centi,' seller=',sw.foc_balance_centi,' owner=',x.account,' sales=',(SELECT COUNT(*) FROM character_market_sales WHERE command_id=@buy1))
FROM characters x,economy_wallets bw,economy_wallets sw WHERE x.guid=5001 AND bw.account_id=100 AND sw.account_id=200;

-- 5. Un segundo comprador tarde no paga ni obtiene el personaje.
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,listing_id,price_foc_centi,status) VALUES (101,'s-buy-late',REPEAT('e',64),'buy',5001,@listing2,5000,'processing');
SET @late=LAST_INSERT_ID();
CALL forja_character_market_execute(@late);
SELECT CONCAT('T06 late=',c.status,'/',c.result_code,' buyer101=',w.foc_balance_centi,' owner=',x.account) FROM character_market_commands c JOIN economy_wallets w ON w.account_id=101 JOIN characters x ON x.guid=5001 WHERE c.id=@late;

-- 6. Saldo insuficiente revierte por completo y deja la publicacion activa.
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,price_foc_centi,status) VALUES (200,'s-create-3',REPEAT('f',64),'create',5006,9000,'processing');
SET @create3=LAST_INSERT_ID();
CALL forja_character_market_execute(@create3);
SET @listing3=(SELECT listing_id FROM character_market_commands WHERE id=@create3);
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,listing_id,price_foc_centi,status) VALUES (101,'s-buy-poor',REPEAT('1',64),'buy',5006,@listing3,9000,'processing');
SET @poor=LAST_INSERT_ID();
CALL forja_character_market_execute(@poor);
SELECT CONCAT('T07 insufficient=',c.status,'/',c.result_code,' reason=',c.result_message,' buyer101=',w.foc_balance_centi,' owner=',x.account,' listing=',l.status) FROM character_market_commands c JOIN economy_wallets w ON w.account_id=101 JOIN characters x ON x.guid=5006 JOIN character_market_listings l ON l.id=@listing3 WHERE c.id=@poor;

-- 7. Buzon, conexion, nivel y precio se rechazan antes de crear custodia.
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,price_foc_centi,status) VALUES (200,'s-mail',REPEAT('2',64),'create',5002,2000,'processing'); SET @mailcmd=LAST_INSERT_ID(); CALL forja_character_market_execute(@mailcmd);
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,price_foc_centi,status) VALUES (200,'s-online',REPEAT('3',64),'create',5003,2000,'processing'); SET @online=LAST_INSERT_ID(); CALL forja_character_market_execute(@online);
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,price_foc_centi,status) VALUES (200,'s-level',REPEAT('4',64),'create',5004,2000,'processing'); SET @level=LAST_INSERT_ID(); CALL forja_character_market_execute(@level);
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,price_foc_centi,status) VALUES (200,'s-price',REPEAT('5',64),'create',5007,1,'processing'); SET @price=LAST_INSERT_ID(); CALL forja_character_market_execute(@price);
SELECT CONCAT('T08 eligibility mail=',(SELECT result_message FROM character_market_commands WHERE id=@mailcmd),' | online=',(SELECT result_message FROM character_market_commands WHERE id=@online),' | level=',(SELECT result_message FROM character_market_commands WHERE id=@level),' | price=',(SELECT result_message FROM character_market_commands WHERE id=@price));
SELECT CONCAT('T09 rejectedOwners keept=',COUNT(*),' owned=200') FROM characters WHERE guid IN (5002,5003,5004,5007) AND account=200;

-- 8. No se puede comprar desde la misma cuenta vendedora.
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,price_foc_centi,status) VALUES (200,'s-create-own',REPEAT('6',64),'create',5007,2000,'processing'); SET @owncreate=LAST_INSERT_ID(); CALL forja_character_market_execute(@owncreate); SET @ownlisting=(SELECT listing_id FROM character_market_commands WHERE id=@owncreate);
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,listing_id,price_foc_centi,status) VALUES (200,'s-buy-own',REPEAT('7',64),'buy',5007,@ownlisting,2000,'processing'); SET @ownbuy=LAST_INSERT_ID(); CALL forja_character_market_execute(@ownbuy);
SELECT CONCAT('T10 ownBuy=',c.status,'/',c.result_code,' reason=',c.result_message,' owner=',x.account,' sellerWallet=',w.foc_balance_centi) FROM character_market_commands c JOIN characters x ON x.guid=5007 JOIN economy_wallets w ON w.account_id=200 WHERE c.id=@ownbuy;

-- 9. Deshabilitar el mercado impide nuevas compras, pero permite cancelar y recuperar.
UPDATE character_market_runtime_settings SET enabled=0 WHERE id=1;
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,listing_id,price_foc_centi,status) VALUES (100,'s-buy-closed',REPEAT('8',64),'buy',5007,@ownlisting,2000,'processing'); SET @closed=LAST_INSERT_ID(); CALL forja_character_market_execute(@closed);
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,listing_id,price_foc_centi,status) VALUES (200,'s-cancel-closed',REPEAT('9',64),'cancel',5007,@ownlisting,2000,'processing'); SET @cancelclosed=LAST_INSERT_ID(); CALL forja_character_market_execute(@cancelclosed);
SELECT CONCAT('T11 disabled buy=',(SELECT CONCAT(status,'/',result_code) FROM character_market_commands WHERE id=@closed),' cancel=',(SELECT CONCAT(status,'/',result_code) FROM character_market_commands WHERE id=@cancelclosed),' owner=',account,' listing=',(SELECT status FROM character_market_listings WHERE id=@ownlisting)) FROM characters WHERE guid=5007;
UPDATE character_market_runtime_settings SET enabled=1 WHERE id=1;

-- 10. Cancelar la publicacion que el comprador pobre dejo activa recupera al personaje.
INSERT INTO character_market_commands (account_id,idempotency_key,request_hash,action,character_guid,listing_id,price_foc_centi,status) VALUES (200,'s-cancel-poor',REPEAT('0',64),'cancel',5006,@listing3,9000,'processing'); SET @cpoor=LAST_INSERT_ID(); CALL forja_character_market_execute(@cpoor);
SELECT CONCAT('T12 cleanup cancel=',c.result_code,' recoveredOwner=',(SELECT account FROM characters WHERE guid=5006),' buyer101=',(SELECT foc_balance_centi FROM economy_wallets WHERE account_id=101)) FROM character_market_commands c WHERE c.idempotency_key='s-cancel-poor';

-- 11. Conservacion global: saldos de usuarios + comisiones retenidas = saldo inicial.
SELECT CONCAT('T13 conservation initial=11100 finalWallets=',SUM(foc_balance_centi),' fee=',(SELECT SUM(fee_foc_centi) FROM character_market_sales),' expectedFinal=',11100-(SELECT SUM(fee_foc_centi) FROM character_market_sales)) FROM economy_wallets;
SELECT CONCAT('T14 audit listings=',(SELECT COUNT(*) FROM character_market_listings),' sales=',(SELECT COUNT(*) FROM character_market_sales),' events=',(SELECT COUNT(*) FROM character_market_events),' active=',(SELECT COUNT(*) FROM character_market_listings WHERE status='active'));
