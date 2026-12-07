import {configurationValues} from '../../packages/contracts/app-config.mjs';
import {loadConfiguration,rotateConfigurationFile} from './app-config-manager.mjs';
import {activate} from './installer-engine.mjs';
export async function rotateRuntimeConfiguration(s,values,status,{ctx,execute=activate,verify=loadConfiguration,rotate=rotateConfigurationFile}){
 if(!['RUNNING','STOPPED'].includes(status)||!s.configuration)throw Error('APP_CONFIG_ROTATION_STATE_CONFLICT');
 const clean=configurationValues(s.configuration,values),root=ctx.root??'/installer';
 await verify(s,root);const running=status==='RUNNING';
 if(running)await execute(s,'stop',ctx);
 let change;
 try{await ctx.progress?.('ROTATE_CONFIG');change=await rotate(s,clean,root);}
 catch(e){if(e.message==='APP_CONFIG_ROTATION_RECONCILIATION_REQUIRED')throw e;if(running)await execute(s,'start',ctx);return {status,restored:true,error:'APP_CONFIG_ROTATION_PREPARE_FAILED_RESTORED'};}
 if(!running){await change.commit();return {status:'STOPPED',restored:false};}
 try{await execute(s,'start',ctx);}
 catch(e){
  await execute(s,'stop',ctx);await ctx.progress?.('RESTORE_CONFIG');await change.rollback();await execute(s,'start',ctx);
  return {status:'RUNNING',restored:true,error:'APP_CONFIG_ROTATION_FAILED_RESTORED'};
 }
 await change.commit();return {status:'RUNNING',restored:false};
}
