"""Provisiona staging aislado Forja Market en el VPS. No usa datos reales de cuenta/personaje."""
import json, os, subprocess, time
LOG=open('/tmp/forja_stage_progress.log','w',buffering=1)
def say(*a): print(time.strftime('%H:%M:%S'),*a,file=LOG)
def out(*a): return subprocess.check_output(list(a),text=True).strip()
OLD='178be747-d58c-4e2e-bcb8-a3e88ae4e629'; DEST='/var/lib/forja-stage-market'
def mysql(sql, db=''):
    p=subprocess.run(['docker','exec','-i',MC,'sh','-c','mysql -uroot -p"$MYSQL_ROOT_PASSWORD" -N -B '+db],input=sql,text=True,capture_output=True)
    if p.returncode: raise RuntimeError(p.stderr[-300:])
    return p.stdout
try:
    MC=out('docker','ps','--filter','ancestor=mysql:8.4','--format','{{.Names}}').splitlines()[0]
    src=out('docker','inspect','-f','{{range .Mounts}}{{if eq .Destination "/home/container"}}{{.Source}}{{end}}{{end}}',OLD)
    say('COPY_VOLUME',src,'->',DEST)
    subprocess.run(['rm','-rf',DEST],check=True)
    subprocess.run(['cp','-a','--reflink=auto',src,DEST],check=True)
    say('VOLUME_OK')
    sql="""DROP DATABASE IF EXISTS acore_phase0_auth; DROP DATABASE IF EXISTS acore_phase0_characters; DROP DATABASE IF EXISTS acore_phase0_world; CREATE DATABASE acore_phase0_auth; CREATE DATABASE acore_phase0_characters; CREATE DATABASE acore_phase0_world; GRANT ALL PRIVILEGES ON acore_phase0_auth.* TO 'forja_api'@'%'; GRANT ALL PRIVILEGES ON acore_phase0_characters.* TO 'forja_api'@'%'; GRANT ALL PRIVILEGES ON acore_phase0_world.* TO 'forja_api'@'%'; GRANT ALL PRIVILEGES ON acore_phase0_auth.* TO 'acore'@'%'; GRANT ALL PRIVILEGES ON acore_phase0_characters.* TO 'acore'@'%'; GRANT ALL PRIVILEGES ON acore_phase0_world.* TO 'acore'@'%'; FLUSH PRIVILEGES;"""
    mysql(sql); say('SCHEMAS_CREATED')
    for srcn,dst,data in [('acore_auth','acore_phase0_auth',False),('acore_characters','acore_phase0_characters',False),('acore_world','acore_phase0_world',True)]:
        say('DUMP_START',srcn,data)
        cmd='mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --skip-triggers --skip-routines --skip-events '+(('--no-data ' if not data else '')+srcn)
        dump=subprocess.run(['docker','exec',MC,'sh','-c',cmd],capture_output=True)
        if dump.returncode: raise RuntimeError('dump '+srcn+' '+dump.stderr.decode()[-200:])
        m=subprocess.run(['docker','exec','-i',MC,'sh','-c','mysql -uroot -p"$MYSQL_ROOT_PASSWORD" '+dst],input=dump.stdout,capture_output=True)
        if m.returncode: raise RuntimeError('load '+dst+' '+m.stderr.decode()[-200:])
        say('LOAD_OK',dst,len(dump.stdout))
    say('PROVISION_OK',DEST)
except Exception as e:
    say('ERROR',repr(e)); raise
