import {serve} from '../server.mjs';
import {fileURLToPath} from 'node:url';
import {browserSpaceId,runBrowserSuite} from './browser-driver.mjs';
// Rulers browser suite (docs/prd/RULERS.md): tests/fixtures/rulers.html. Read-only server.
const root=fileURLToPath(new URL('../',import.meta.url)),spaceId=browserSpaceId();
const server=await serve(root);
try{
 const code=await runBrowserSuite({suite:'rulers-browser.mjs',name:'rulersTest',config:{spaceId,base:server.url},wrap:true});
 if(code!==0)throw new Error('Rulers checks failed'+(spaceId?'; resume the same test space.':'.'));
 if(server.writes)throw new Error('Rulers suite attempted server writes.');
 console.log('PASS rulers; server writes: 0');
}finally{await server.close();}
