"""Crea fixtures sintéticos y arranca worldserver de staging aislado (sin puertos públicos)."""
import json, os, subprocess, sys, time
MC=subprocess.check_output(['docker','ps','--filter','ancestor=mysql:8.4','--format','{{.Names}}'],text=True).strip()
def sql(q,cap=False):
 p=subprocess.run(['docker','exec','-i',MC,'sh','-c','mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -B'],input=q,text=True,capture_output=True)
 if p.returncode: raise RuntimeError(p.stderr[-300:])
 return [x.split('\t') for x in p.stdout.splitlines() if x] if cap else None
C='acore_phase0_characters'; A='acore_phase0_auth'
# Fixtures exclusivamente sintéticos: 3 personajes, un objeto y una subasta.
sql(f"DELETE FROM {C}.market_auction_events; DELETE FROM {C}.market_auction_commands; DELETE FROM {C}.auctionhouse; DELETE FROM {C}.character_inventory; DELETE FROM {C}.item_instance; DELETE FROM {C}.characters; UPDATE {C}.market_runtime_settings SET write_enabled=0 WHERE id=1;")
req=sql(f"SELECT COLUMN_NAME FROM information_schema.columns WHERE table_schema='{C}' AND table_name='characters' AND is_nullable='NO' AND column_default IS NULL AND extra NOT LIKE '%auto_increment%' ORDER BY ordinal_position;",True)
for g,acct,nm,money in [(90001,1001,'StageSeller',5000000),(90002,1002,'StageBidder1',5000000),(90003,1003,'StageBidder2',5000000),(90004,1004,'StageOwner2',5000000)]:
 cols=['guid','account','name']; vals=[str(g),str(acct),"'"+nm+"'"]
 for (col,) in req:
  if col not in ('guid','account','name'): cols.append('`'+col+'`'); vals.append('0')
 cols+=['money','level','race','class','gender','online','xp']; vals+=[str(money),'80','1','1','0','0','0']
 sql(f"INSERT INTO {C}.characters ({','.join(cols)}) VALUES ({','.join(vals)});")
sql(f"INSERT INTO acore_phase0_world.item_instance (itemEntry,owner_guid,count,enchantments) VALUES (19019,90001,1,'')" if False else f"INSERT INTO {C}.item_instance (itemEntry,owner_guid,count,enchantments) VALUES (19019,90001,1,'')") if False else None
# item_instance vive en characters; guid manual para no depender de AUTO_INCREMENT.
expiry=int(os.environ.get('FORJA_TEST_EXPIRY_SECONDS','3600'))
sql(f"INSERT INTO {C}.item_instance (guid,itemEntry,owner_guid,count,enchantments) VALUES (910001,19019,90001,1,''); INSERT INTO {C}.character_inventory (guid,bag,slot,item) VALUES (90001,0,23,910001); INSERT INTO {C}.auctionhouse (id,houseid,itemguid,itemowner,buyguid,lastbid,startbid,buyoutprice,time) VALUES (990001,7,910001,90001,0,0,100000,200000,UNIX_TIMESTAMP()+{expiry});")
# Referencia de realm estática para authserver/worldserver.
sql(f"INSERT IGNORE INTO {A}.realmlist SELECT * FROM acore_auth.realmlist LIMIT 1;")
print('FIXTURES_OK',flush=True)
# Candidato análogo al contenedor de producción, sin puertos publicados.
old=json.loads(subprocess.check_output(['docker','inspect','178be747-d58c-4e2e-bcb8-a3e88ae4e629'],text=True))[0]
name='forja-stage-market-world'; subprocess.run(['docker','rm','-f',name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
img='ghcr.io/captainjail/azerothcore-progressive-pelican:latest'; c=old['Config']; h=old['HostConfig']
env=dict(x.split('=',1) for x in c['Env'] if '=' in x)
env.update({'DB_AUTH_NAME':'acore_phase0_auth','DB_WORLD_NAME':'acore_phase0_world','DB_CHARACTERS_NAME':'acore_phase0_characters','SERVER_UUID':'forja-stage-phase0','SERVER_ADDRESS':'127.0.0.1'})
if os.environ.get('FORJA_TEST_PAUSE_MS'):
 env['FORJA_MARKET_TEST_PAUSE_AFTER_COMMIT_MS']=os.environ['FORJA_TEST_PAUSE_MS']
fd=os.open('/tmp/forja-stage.env',os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
with os.fdopen(fd,'w') as f: f.write('\n'.join(k+'='+v for k,v in env.items() if '\n' not in v)+'\n')
open('/tmp/forja-stage-machine-id','w').write('11111111-2222-4333-8444-555555555555\n')
args=['docker','run','-dit','--name',name,'--hostname','forja-stage-phase0','--user',c['User'],'--workdir',c['WorkingDir'],'--env-file','/tmp/forja-stage.env','--network',h['NetworkMode'],'--entrypoint',c['Entrypoint'][0],'-v','/etc/pelican/group:/etc/group:ro','-v','/etc/pelican/passwd:/etc/passwd:ro','-v','/tmp/forja-stage-machine-id:/etc/machine-id:ro','-v','/var/lib/forja-stage-market:/home/container:rw',img]+c['Entrypoint'][1:]+c['Cmd']
r=subprocess.run(args,text=True,capture_output=True); os.remove('/tmp/forja-stage.env')
print('START_RC',r.returncode,'ID',r.stdout.strip()[:12],r.stderr[-300:],flush=True)
