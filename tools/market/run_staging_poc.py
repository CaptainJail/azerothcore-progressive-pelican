import json, subprocess, time
MC=subprocess.check_output(['docker','ps','--filter','ancestor=mysql:8.4','--format','{{.Names}}'],text=True).splitlines()[0]
def sql(q):
 p=subprocess.run(['docker','exec','-i',MC,'sh','-c','mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -B'],input='USE acore_phase0_characters; '+q,text=True,capture_output=True,timeout=30)
 if p.returncode: raise RuntimeError(p.stderr[-400:])
 return [x.split('\t') for x in p.stdout.splitlines() if x]
def check(n,c,d=''):
 if not c: raise AssertionError(f'{n}: {d}')
 print('PASS',n,flush=True)
def command(action,guid,acct,amount,expbid,expbuy,key):
 h=(key*64)[:64]
 return int(sql(f"INSERT INTO market_auction_commands (idempotency_key,request_hash,account_id,character_guid,action,auction_id,house_id,amount_copper,expected_current_bid,expected_buyout) VALUES ('{key}','{h}',{acct},{guid},'{action}',990001,7,{amount},{expbid},{expbuy}); SELECT LAST_INSERT_ID();")[-1][0])
def wait(cid):
 for _ in range(40):
  r=sql(f"SELECT status,IFNULL(error_code,''),IFNULL(error_message,''),result_bidder_guid,result_bid_copper,attempts FROM market_auction_commands WHERE id={cid};")[0]
  if r[0] not in ('pending','processing'): return r
  time.sleep(.5)
 raise AssertionError('timeout '+str(cid))
def money(g): return int(sql(f"SELECT money FROM characters WHERE guid={g};")[0][0])
try:
 c0=command('bid',90003,1003,105000,100000,200000,'poc-disabled')
 time.sleep(1.2)
 r=sql(f"SELECT status,attempts FROM market_auction_commands WHERE id={c0};")[0]
 check('con interruptor global apagado la orden no se reclama',r==['pending','0'],r)
 check('interruptor apagado no mueve oro',money(90003)==5000000 and money(90002)==5000000)
 sql(f"DELETE FROM market_auction_commands WHERE id={c0} AND status='pending';")
 sql("UPDATE market_runtime_settings SET write_enabled=1 WHERE id=1;")
 cden=command('bid',90004,1004,105000,100000,200000,'poc-denied')
 r=wait(cden); check('cuenta fuera de lista blanca rechazada por el mundo',r[0]=='failed' and r[1]=='ACCOUNT_NOT_ALLOWED',r)
 check('cuenta no autorizada no mueve oro',money(90004)==5000000,money(90004))
 # Carrera de saldo: el mundo lee 5.000.000 antes de que otra sesión confirme
 # un saldo de 100 cobre. El débito condicional debe emitir SIGNAL y revertir.
 lock=subprocess.Popen(['docker','exec',MC,'sh','-c','mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -B -e "USE acore_phase0_characters; START TRANSACTION; UPDATE characters SET money=100 WHERE guid=90002; DO SLEEP(9); COMMIT;"'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 time.sleep(1.2)
 c1=command('bid',90002,1002,100000,100000,200000,'poc-bid-one')
 in_flight=None
 for _ in range(30):
  rr=sql(f"SELECT status,attempts FROM market_auction_commands WHERE id={c1};")[0]
  if rr==['processing','1']:
   in_flight=rr; break
  time.sleep(.2)
 check('orden reclamada mientras la transaccion sigue pendiente',in_flight==['processing','1'],in_flight)
 time.sleep(1.5)
 a=sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]
 check('mientras la transaccion esta pendiente la subasta viva no se modifica',money(90002)==5000000 and a==['0','0'],(money(90002),a))
 lock.wait(timeout=20)
 time.sleep(1.2)
 r=sql(f"SELECT status,attempts FROM market_auction_commands WHERE id={c1};")[0]
 check('SIGNAL de saldo deja la orden processing sin completar',r==['processing','1'] and money(90002)==100 and sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]==['0','0'] and sql("SELECT COUNT(*) FROM market_auction_events;")[0][0]=='0',(r,money(90002)))
 sql("UPDATE characters SET money=5000000 WHERE guid=90002;")
 sql(f"UPDATE market_auction_commands SET claimed_at=DATE_SUB(NOW(3),INTERVAL 61 SECOND) WHERE id={c1};")
 r=wait(c1); check('primera puja completada tras recuperar saldo y reintentar',r[0]=='completed' and r[3]=='90002' and r[4]=='100000' and r[5]=='2',r)
 check('primer postor paga 100000',money(90002)==4900000,money(90002))
 a=sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]; check('subasta actualizada en memoria y DB',a==['100000','90002'],a)
 c2=command('bid',90003,1003,100000,100000,200000,'poc-bid-low')
 r=wait(c2); check('puja insuficiente rechazada',r[0]=='failed' and r[1]=='BID_TOO_LOW',r)
 check('rechazo no mueve oro',money(90003)==5000000,money(90003))
 sql("DROP TRIGGER IF EXISTS forja_test_fail_events; CREATE TRIGGER forja_test_fail_events BEFORE INSERT ON market_auction_events FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='FORJA_TEST_FAILURE';")
 c3=command('bid',90003,1003,105000,100000,200000,'poc-bid-two')
 failed_in_flight=None
 for _ in range(30):
  rr=sql(f"SELECT status,attempts FROM market_auction_commands WHERE id={c3};")[0]
  if rr==['processing','1']:
   failed_in_flight=rr; break
  time.sleep(.2)
 time.sleep(1.5)
 check('fallo de auditoria deja la orden en processing para recuperacion',failed_in_flight==['processing','1'],failed_in_flight)
 mails_after_fail=sql("SELECT COUNT(*) FROM mail WHERE receiver IN (90002,90003,90001);")[0][0]
 check('fallo asincrono revierte oro, subasta, correos y auditoria',money(90003)==5000000 and money(90002)==4900000 and sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]==['100000','90002'] and mails_after_fail=='0' and sql("SELECT COUNT(*) FROM market_auction_events;")[0][0]=='1',(money(90003),money(90002),mails_after_fail))
 sql("DROP TRIGGER forja_test_fail_events;")
 sql(f"UPDATE market_auction_commands SET claimed_at=DATE_SUB(NOW(3),INTERVAL 61 SECOND) WHERE id={c3};")
 r=wait(c3); check('recuperacion reintenta la misma orden y completa en el segundo intento',r[0]=='completed' and r[4]=='105000' and r[5]=='2',r)
 check('segundo postor paga 105000',money(90003)==4895000,money(90003))
 check('primer postor conserva cargo hasta reembolso',money(90002)==4900000,money(90002))
 mails=sql("SELECT receiver,subject,money,has_items FROM mail WHERE receiver IN (90002,90003,90001) ORDER BY id;"); check('correo de reembolso al primer postor por 100000',any(x[0]=='90002' and x[2]=='100000' for x in mails),mails)
 c4=command('buyout',90002,1002,200000,105000,200000,'poc-buyout')
 r=wait(c4); check('compra inmediata completada',r[0]=='completed' and r[4]=='200000',r)
 check('comprador paga buyout completo 200000',money(90002)==4700000,money(90002))
 mails=sql("SELECT receiver,subject,money,has_items FROM mail WHERE receiver IN (90002,90003,90001) ORDER BY id;"); check('vendedor recibe 170000 neto (comision nativa 15 por ciento)',any(x[0]=='90001' and x[2]=='170000' for x in mails),mails); check('comprador recibe objeto y comprador anterior reembolso 105000',any(x[0]=='90002' and x[3]=='1' for x in mails) and any(x[0]=='90003' and x[2]=='105000' for x in mails),mails)
 a=sql("SELECT COUNT(*) FROM auctionhouse WHERE id=990001;"); check('subasta quitada al completar buyout',a==[['0']],a)
 ev=sql("SELECT command_id,event_type,actor_guid,previous_bidder_guid,amount_copper,previous_bid_copper,seller_guid FROM market_auction_events ORDER BY id;"); check('auditoria exacta de tres operaciones completadas',len(ev)==3,ev)
 c5=command('bid',90002,1002,100000,200000,0,'poc-after-sold'); r=wait(c5); check('orden tras vender falla sin mover oro',r[0]=='failed' and r[1]=='AUCTION_NOT_FOUND' and money(90002)==4700000,(r,money(90002)))
 st=sql("SELECT status,COUNT(*) FROM market_auction_commands GROUP BY status ORDER BY status;"); check('contabilidad de ordenes 3 completadas 3 fallidas',st==[['completed','3'],['failed','3']],st)
 print('RESULT_STAGE_POC_OK',json.dumps({'mails':mails,'events':ev,'orders':st}),flush=True)
finally:
 sql("UPDATE market_runtime_settings SET write_enabled=0 WHERE id=1;")
