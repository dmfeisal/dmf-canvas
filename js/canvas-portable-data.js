import {defaultTextStyle,hasSchema5Style} from './canvas-instance-text-style.js';
import {legacyStickyColors} from './canvas-instance-sticky.js';
const limit=1048576;
// A record needs schema 5 (portable version 4) when it sets ink, line height, letter spacing or a new paper colour.
// Raw input may omit the schema 5 keys, so typography is read with the defaults applied first.
export const isSchema5Record=data=>{
 const typography=data?.state?.typography;
 return typography!==undefined&&hasSchema5Style({...defaultTextStyle,...typography})||data?.type==='sticky'&&data.state?.paperColor!==undefined&&!legacyStickyColors.includes(data.state.paperColor);
};
// The object validator returns fresh records, so a key it does not return was unknown. Refuse it rather than drop it silently.
function refuseDroppedFields(input,output){
 if(Array.isArray(input)){input.forEach((item,index)=>refuseDroppedFields(item,output?.[index]));return;}
 if(!input||typeof input!=='object')return;
 for(const key of Object.keys(input)){if(!output||!Object.hasOwn(output,key))throw new TypeError('Portable records cannot carry the unknown field '+key+'.');refuseDroppedFields(input[key],output[key]);}
}
// The lowest portable version that can carry these records. Older readers reject a higher version instead of dropping data.
export const portableVersion=records=>records.some(isSchema5Record)?4:records.some(data=>data?.type==='shape')?3:records.some(data=>data?.tool==='highlighter')?2:1;
// Node IDs are random and opaque: 128 bits as hex, prefixed so they read as nodes. Never derived from registration order.
export function newPortableId(){const bytes=globalThis.crypto.getRandomValues(new Uint8Array(16));return 'node-'+[...bytes].map(byte=>byte.toString(16).padStart(2,'0')).join('');}
export function validatePortable(input,validate){
 if(typeof validate!=='function')throw new TypeError('A document record validator is required.');
 const raw=JSON.stringify(input);if(!raw||new TextEncoder().encode(raw).byteLength>limit)throw new RangeError('Portable document exceeds 1 MiB.');
 const value=JSON.parse(raw);
 if(value?.format!=='dmf-canvas-portable'||![1,2,3,4].includes(value.version)||!Array.isArray(value.nodes)||value.nodes.length>50)throw new TypeError('Unsupported portable document.');
 const ids=new Set(),groups=new Map();
 const nodes=value.nodes.map(node=>{
  if(typeof node?.id!=='string'||! /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(node.id)||ids.has(node.id))throw new TypeError('Portable node IDs must be unique bounded identifiers.');
  ids.add(node.id);const data=validate(node.data);refuseDroppedFields(node.data,data);if(data.group!==undefined)groups.set(data.group,(groups.get(data.group)??0)+1);
  let source;
  if(node.source!==undefined){if(node.source?.format!=='excalidraw'||typeof node.source.id!=='string'||! /^[A-Za-z0-9_-]{1,100}$/.test(node.source.id))throw new TypeError('Invalid node provenance.');source={format:'excalidraw',id:node.source.id};}
  return {id:node.id,data,...(source?{source}:{})};
 });
 if([...groups.values()].some(count=>count<2))throw new TypeError('Portable groups need at least two members.');
 const layers=nodes.map(node=>node.data.layer);if(layers.some(layer=>layer!==undefined)&&(layers.some(layer=>layer===undefined)||new Set(layers).size!==layers.length||layers.some(layer=>layer>=nodes.length)))throw new TypeError('Invalid portable layer order.');
 // Portable version 2 adds Highlighter strokes and version 3 adds shapes; older readers reject them instead of losing data.
 if(value.version===1&&nodes.some(node=>node.data.tool==='highlighter'))throw new TypeError('Portable version 1 cannot carry Highlighter strokes.');
 if(value.version<3&&nodes.some(node=>node.data.type==='shape'))throw new TypeError('Portable versions 1 and 2 cannot carry shapes.');
 // Portable version 4 adds schema 5 styling; a lower claimed version cannot carry it.
 if(value.version<4&&nodes.some(node=>isSchema5Record(node.data)))throw new TypeError('Portable versions 1 to 3 cannot carry schema 5 styling.');
 return {format:'dmf-canvas-portable',version:portableVersion(nodes.map(node=>node.data)),nodes};
}
