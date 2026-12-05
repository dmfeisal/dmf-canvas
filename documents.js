import {validateObject} from './js/canvas-instance-document.js';
import {validatePortable, isSchema5Record, portableVersion} from './js/canvas-portable-data.js';
export const validatePortableDocument=input=>validatePortable(input,validateObject);
export function migrateLegacyDocument(input){
 const raw=JSON.stringify(input);if(!raw||new TextEncoder().encode(raw).byteLength>1048576)throw new RangeError('Board file exceeds 1 MiB.');
 const value=JSON.parse(raw);
 if(value?.format!=='dmf-canvas'||![1,2,3,4,5].includes(value.version)||!Array.isArray(value.originals)||!Array.isArray(value.objects)||value.originals.length+value.objects.length>50)throw new TypeError('Unsupported legacy board.');
 // Original identities are checked for uniqueness only. Node IDs come from position in this file, so migrating the same file always gives the same IDs.
 const originalIds=new Set();
 for(const item of value.originals){if(!Number.isSafeInteger(item?.id)||item.id<1||originalIds.has(item.id))throw new TypeError('Invalid legacy original identity.');originalIds.add(item.id);}
 const nodes=[...value.originals.map(item=>item.data),...value.objects].map((data,index)=>({id:'legacy-s'+value.version+'-'+index,data}));
 if(value.version<5&&nodes.some(node=>isSchema5Record(node.data)))throw new TypeError('Schemas 1 to 4 cannot carry schema 5 styling.');
 if(value.version===1&&nodes.some(node=>node.data?.state?.typography!==undefined||node.data?.layout?.fontSize>200))throw new TypeError('Schema 1 cannot carry Text formatting.');
 if(value.version<3&&nodes.some(node=>node.data?.tool==='highlighter'))throw new TypeError('Schemas 1 and 2 cannot carry Highlighter strokes.');
 if(value.version<4&&nodes.some(node=>node.data?.type==='shape'))throw new TypeError('Schemas 1 to 3 cannot carry shapes.');
 return validatePortableDocument({format:'dmf-canvas-portable',version:portableVersion(nodes.map(node=>node.data)),nodes});
}
export {importExcalidraw} from './js/canvas-import-excalidraw.js';
