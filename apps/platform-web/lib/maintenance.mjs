import {access} from 'node:fs/promises';
// Fail closed if update IPC is unexpectedly unreadable. Reads/health/status remain available.
export async function platformMaintenance(req,env=process.env){
 if(req.method!=='POST'||env.NP_UPDATE_ENABLED!=='true')return false;
 try{await access(env.NP_UPDATE_MAINTENANCE_FILE||'/updater-ipc/maintenance');return true;}catch(e){return e.code!=='ENOENT';}
}
