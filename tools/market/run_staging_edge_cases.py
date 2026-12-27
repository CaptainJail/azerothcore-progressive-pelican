import json, os, subprocess, sys, time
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
def wait(cid,timeout=20):
 end=time.time()+timeout
 while time.time()<end:
  r=sql(f"SELECT status,IFNULL(error_code,''),attempts,IFNULL(result_bid_copper,'') FROM market_auction_commands WHERE id={cid};")[0]
  if r[0] not in ('pending','processing'): return r
  time.sleep(.25)
 raise AssertionError('timeout '+str(cid))
def money(g): return int(sql(f"SELECT money FROM characters WHERE guid={g};")[0][0])
mode=sys.argv[1] if len(sys.argv)>1 else 'auto'
try:
 sql("UPDATE market_runtime_settings SET write_enabled=1 WHERE id=1;")
 if mode=='auto':
  sql("INSERT IGNORE INTO market_write_allowlist(account_id,enabled,note) VALUES(1001,1,'stage owner ownership check');")
  c1=command('bid',90002,1002,100000,100000,200000,'edge-auto-1')
  r=wait(c1); check('auto-puja primera oferta completada',r==['completed','','1','100000'],r)
  c2=command('bid',90002,1002,105000,100000,200000,'edge-auto-2')
  r=wait(c2); check('auto-puja del mismo postor completada',r==['completed','','1','105000'],r)
  check('auto-puja cobra solo el diferencial de 5000',money(90002)==4895000,money(90002))
  check('auto-puja actualiza la subasta',sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]==['105000','90002'])
  check('auto-puja no genera correo de reembolso a si misma',sql("SELECT COUNT(*) FROM mail;")[0][0]=='0')
  a=sql("SELECT previous_bidder_guid,previous_bid_copper,amount_copper,actor_guid FROM market_auction_events ORDER BY id;")
  check('auditoria distingue dos pujas del mismo actor',a==[['0','0','100000','90002'],['90002','100000','105000','90002']],a)
  c3=command('bid',90003,1003,107000,105000,200000,'edge-increment')
  r=wait(c3); check('incremento nativo insuficiente rechazado',r[:3]==['failed','BID_INCREMENT','1'] and money(90003)==5000000,(r,money(90003)))
  c4=command('bid',90003,1003,110250,99999,200000,'edge-stale')
  r=wait(c4); check('snapshot obsoleto de puja rechazado',r[:3]==['failed','STALE_AUCTION','1'] and money(90003)==5000000,r)
  c5=command('bid',90001,1001,110250,105000,200000,'edge-owner')
  r=wait(c5); check('el vendedor no puede pujar su propia subasta',r[:3]==['failed','CANNOT_BID_OWN_AUCTION','1'] and money(90001)==5000000,r)
  c6=command('buyout',90002,1002,200000,105000,200000,'edge-auto-buyout')
  r=wait(c6); check('compra inmediata por el postor actual completada',r==['completed','','1','200000'],r)
  check('auto-compra cobra solo 95000 restantes',money(90002)==4800000,money(90002))
  mails=sql("SELECT receiver,money,has_items FROM mail ORDER BY id;")
  check('auto-compra envia al vendedor 170000 neto y al comprador el objeto',any(x[0]=='90001' and x[1]=='170000' for x in mails) and any(x[0]=='90002' and x[2]=='1' for x in mails),mails)
  check('no se envia reembolso al mismo postor',not any(x[0]=='90002' and x[1]=='105000' for x in mails),mails)
  ev=sql("SELECT event_type,actor_guid,previous_bidder_guid,amount_copper,previous_bid_copper FROM market_auction_events ORDER BY id;")
  check('auditoria exacta auto-puja, auto-alza y auto-compra',ev==[['bid','90002','0','100000','0'],['bid','90002','90002','105000','100000'],['buyout','90002','90002','200000','105000']],ev)
  st=sql("SELECT status,error_code,COUNT(*) FROM market_auction_commands GROUP BY status,error_code ORDER BY status,error_code;")
  check('contabilidad aristas 3 completadas 3 rechazadas',st==[['completed','NULL','3'],['failed','BID_INCREMENT','1'],['failed','CANNOT_BID_OWN_AUCTION','1'],['failed','STALE_AUCTION','1']],st)
  print('EDGE_AUTO_OK',json.dumps({'mails':mails,'events':ev,'orders':st}),flush=True)
 elif mode=='exhausted':
  sql("DROP TRIGGER IF EXISTS forja_test_fail_events; CREATE TRIGGER forja_test_fail_events BEFORE INSERT ON market_auction_events FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='FORJA_TEST_FAILURE';")
  cid=command('bid',90002,1002,100000,100000,200000,'edge-exhaust')
  for attempt in (1,2,3):
   end=time.time()+15
   while time.time()<end:
    r=sql(f"SELECT status,attempts FROM market_auction_commands WHERE id={cid};")[0]
    if r==['processing',str(attempt)]: break
    time.sleep(.2)
   check(f'intento {attempt} reclamado y fallido queda processing',r==['processing',str(attempt)],r)
   time.sleep(1)
   check(f'tras intento {attempt} no hay efectos',money(90002)==5000000 and sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]==['0','0'] and sql("SELECT COUNT(*) FROM market_auction_events;")[0][0]=='0' and sql("SELECT COUNT(*) FROM mail;")[0][0]=='0')
   sql(f"UPDATE market_auction_commands SET claimed_at=DATE_SUB(NOW(3),INTERVAL 61 SECOND) WHERE id={cid};")
  r=wait(cid); check('tercer fallo agota reintentos y marca RETRY_EXHAUSTED',r==['failed','RETRY_EXHAUSTED','3',''],r)
  check('agotamiento no mueve oro ni toca subasta',money(90002)==5000000 and sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]==['0','0'])
  sql("DROP TRIGGER IF EXISTS forja_test_fail_events;")
  print('EDGE_EXHAUSTED_OK',json.dumps({'order':sql(f"SELECT id,status,error_code,error_message,attempts FROM market_auction_commands WHERE id={cid};")[0]}),flush=True)
 elif mode=='expired':
  before=sql("SELECT COUNT(*) FROM auctionhouse WHERE id=990001;")[0][0]
  cid=command('bid',90002,1002,100000,100000,200000,'edge-expired')
  r=wait(cid); check('subasta vencida durante el arranque ya no existe y la orden falla',before=='0' and r[:3]==['failed','AUCTION_NOT_FOUND','1'] and money(90002)==5000000,(before,r,money(90002)))
  check('vencimiento nativo devuelve el objeto al vendedor sin puja',sql("SELECT COUNT(*) FROM market_auction_events;")[0][0]=='0' and any(x[0]=='90001' for x in sql("SELECT receiver FROM mail;")),sql("SELECT receiver,has_items FROM mail;"))
  print('EDGE_EXPIRED_OK',before,flush=True)
 else:
  raise RuntimeError('modo desconocido '+mode)
finally:
 sql("UPDATE market_runtime_settings SET write_enabled=0 WHERE id=1;")
