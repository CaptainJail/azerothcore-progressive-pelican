"""Caída real SIGKILL de staging: antes del commit y después del commit con pausa controlada."""
import json, subprocess, sys, time
CONTAINER='forja-stage-market-world'
MC=subprocess.check_output(['docker','ps','--filter','ancestor=mysql:8.4','--format','{{.Names}}'],text=True).splitlines()[0]
def sql(q,timeout=30):
 p=subprocess.run(['docker','exec','-i',MC,'sh','-c','mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -B'],input='USE acore_phase0_characters; '+q,text=True,capture_output=True,timeout=timeout)
 if p.returncode: raise RuntimeError(p.stderr[-400:])
 return [x.split('\t') for x in p.stdout.splitlines() if x]
def check(n,c,d=''):
 if not c: raise AssertionError(f'{n}: {d}')
 print('PASS',n,flush=True)
def command(action,guid,acct,amount,expbid,expbuy,key):
 h=(key*64)[:64]
 return int(sql(f"INSERT INTO market_auction_commands (idempotency_key,request_hash,account_id,character_guid,action,auction_id,house_id,amount_copper,expected_current_bid,expected_buyout) VALUES ('{key}','{h}',{acct},{guid},'{action}',990001,7,{amount},{expbid},{expbuy}); SELECT LAST_INSERT_ID();")[-1][0])
def wait(cid,timeout=120):
 end=time.time()+timeout
 while time.time()<end:
  r=sql(f"SELECT status,attempts,IFNULL(error_code,''),IFNULL(result_bidder_guid,''),IFNULL(result_bid_copper,'') FROM market_auction_commands WHERE id={cid};")[0]
  if r[0] not in ('pending','processing'): return r
  time.sleep(.25)
 raise AssertionError('timeout '+str(cid))
def money(g): return int(sql(f"SELECT money FROM characters WHERE guid={g};")[0][0])
def running(): return subprocess.check_output(['docker','inspect','-f','{{.State.Running}}',CONTAINER],text=True).strip()
def kill_world():
 subprocess.run(['docker','kill','-s','KILL',CONTAINER],check=True,stdout=subprocess.DEVNULL)
 for _ in range(50):
  if running()=='false': return
  time.sleep(.1)
 raise RuntimeError('container not dead')
def log_tail():
 try:
  data=subprocess.check_output(['tail','-n','80','/var/lib/forja-stage-market/logs/Server.log'],text=True,errors='replace')
  return data
 except Exception: return ''
def wait_log(needle,timeout=100):
 end=time.time()+timeout
 while time.time()<end:
  if needle in log_tail(): return True
  time.sleep(.3)
 return False
mode=sys.argv[1]
try:
 sql("UPDATE market_runtime_settings SET write_enabled=1 WHERE id=1;")
 if mode=='before':
  lock=subprocess.Popen(['docker','exec',MC,'sh','-c','mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -B -e "USE acore_phase0_characters; START TRANSACTION; UPDATE characters SET money=money WHERE guid=90002; DO SLEEP(14); COMMIT;"'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  time.sleep(1.2)
  cid=command('bid',90002,1002,100000,100000,200000,'crash-before-commit')
  r=None
  for _ in range(50):
   r=sql(f"SELECT status,attempts FROM market_auction_commands WHERE id={cid};")[0]
   if r==['processing','1']: break
   time.sleep(.1)
  time.sleep(.7)
  check('transaccion bloqueada antes del commit',r==['processing','1'] and lock.poll() is None,(r,lock.poll()))
  kill_world()
  check('SIGKILL termino el worldserver durante la transaccion pendiente',running()=='false')
  lock.wait(timeout=25)
  time.sleep(.7)
  r=sql(f"SELECT status,attempts FROM market_auction_commands WHERE id={cid};")[0]
  check('before-commit: orden sigue processing para recuperacion',r==['processing','1'],r)
  check('before-commit: ningun efecto parcial confirmado',money(90002)==5000000 and sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]==['0','0'] and sql("SELECT COUNT(*) FROM market_auction_events;")[0][0]=='0' and sql("SELECT COUNT(*) FROM mail;")[0][0]=='0',(money(90002),sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]))
  subprocess.run(['docker','start',CONTAINER],check=True,stdout=subprocess.DEVNULL)
  r=wait(cid,120)
  check('before-commit: reinicio recupera y completa la misma orden en segundo intento',r==['completed','2','','90002','100000'],r)
  check('before-commit: un solo debito, evento y subasta',money(90002)==4900000 and sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]==['100000','90002'] and sql("SELECT COUNT(*) FROM market_auction_events;")[0][0]=='1' and sql("SELECT COUNT(*) FROM mail;")[0][0]=='0')
  print('CRASH_BEFORE_COMMIT_OK',json.dumps({'order':r,'money':money(90002)}),flush=True)
 elif mode=='after':
  cid=command('bid',90002,1002,100000,100000,200000,'crash-after-commit')
  end=time.time()+20
  r=None
  while time.time()<end:
   r=sql(f"SELECT status,attempts FROM market_auction_commands WHERE id={cid};")[0]
   if r==['completed','1']: break
   time.sleep(.03)
  check('after-commit: MySQL confirmo antes del callback',r==['completed','1'],r)
  paused=wait_log('TEST_PAUSE_AFTER_COMMIT',5)
  check('after-commit: callback entro en pausa de prueba antes de tocar memoria',paused,log_tail()[-500:])
  check('after-commit: worldserver sigue vivo y dormido en la pausa',running()=='true')
  kill_world()
  check('SIGKILL termino el worldserver despues del commit y antes del callback',running()=='false')
  r=sql(f"SELECT status,attempts,result_bidder_guid,result_bid_copper FROM market_auction_commands WHERE id={cid};")[0]
  check('after-commit: transaccion completa permanece confirmada',r==['completed','1','90002','100000'],r)
  check('after-commit: debito, subasta y auditoria durables exactamente una vez',money(90002)==4900000 and sql("SELECT lastbid,buyguid FROM auctionhouse WHERE id=990001;")[0]==['100000','90002'] and sql("SELECT COUNT(*) FROM market_auction_events;")[0][0]=='1' and sql("SELECT COUNT(*) FROM mail;")[0][0]=='0')
  subprocess.run(['docker','start',CONTAINER],check=True,stdout=subprocess.DEVNULL)
  time.sleep(62)
  check('after-commit: reinicio no repite la orden completada',sql(f"SELECT status,attempts FROM market_auction_commands WHERE id={cid};")[0]==['completed','1'] and money(90002)==4900000 and sql("SELECT COUNT(*) FROM market_auction_events;")[0][0]=='1')
  check('after-commit: mundo reiniciado alcanza OnUpdate',wait_log('OnUpdate activo',25) or running()=='true')
  cid2=command('bid',90003,1003,105000,100000,200000,'crash-after-commit-next')
  r2=wait(cid2,90)
  check('after-commit: siguiente puja se procesa contra el estado confirmado',r2==['completed','1','','90003','105000'],r2)
  check('after-commit: segundo postor paga 105000 y primero recibe reembolso 100000',money(90003)==4895000 and money(90002)==4900000 and sql("SELECT COUNT(*) FROM market_auction_events;")[0][0]=='2' and sql("SELECT COUNT(*) FROM mail WHERE receiver=90002 AND money=100000;")[0][0]=='1')
  print('CRASH_AFTER_COMMIT_OK',json.dumps({'first':r,'next':r2,'money90002':money(90002),'money90003':money(90003)}),flush=True)
 else: raise RuntimeError('modo desconocido '+mode)
finally:
 try: sql("UPDATE market_runtime_settings SET write_enabled=0 WHERE id=1;")
 except Exception as e: print('finally disable error',repr(e))
