// Rulers (docs/prd/RULERS.md) browser checks on tests/fixtures/rulers.html: mounting and labels, pass-through pointers,
// the selection span, snap marks during a real drag, camera off and on, RTL, the no-mount import, and destroy.
const task=await taskSpace(rulersTest.spaceId),page=task.page('p1');if(task.ownership!=='agent')throw new Error('Use an agent-owned space.');
const assert=(value,message)=>{if(!value)throw new Error(message);};let passed=0;const errors=[];let opened=false;
async function check(name,run){console.log('RUN '+name);await run();passed++;console.log('PASS '+name);}
const near=(a,b,tolerance=2)=>Math.abs(a-b)<=tolerance;
await page.cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});
async function open(query=''){
 if(opened)errors.push(...await page.evaluate(()=>window.rulersErrors??[]));
 await page.goto(rulersTest.base+'/tests/fixtures/rulers.html'+query);await page.waitForFunction(()=>!!window.rulersFixture);
 await page.evaluate(()=>{window.rulersErrors=[];window.addEventListener('error',e=>window.rulersErrors.push(e.message));window.addEventListener('unhandledrejection',e=>window.rulersErrors.push(String(e.reason)));});
 opened=true;
}
const boxOf=selector=>page.evaluate(selector=>{const el=document.querySelector(selector);if(!el)return null;const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};},selector);
const hostBox=()=>page.evaluate(()=>{const h=window.rulersFixture.host,r=h.getBoundingClientRect();return {x:r.left+h.clientLeft,y:r.top+h.clientTop,width:h.clientWidth,height:h.clientHeight};});
const counts=()=>page.evaluate(()=>({rulers:document.querySelectorAll('.canvas-rulers').length,x:document.querySelectorAll('.canvas-rulers-ruler--x .canvas-rulers-label').length,y:document.querySelectorAll('.canvas-rulers-ruler--y .canvas-rulers-label').length}));

await check('rulers mount inside the host with labels every 100px',async()=>{
 await open();
 const c=await counts();assert(c.rulers===1,'Expected one ruler set, got '+c.rulers);
 const host=await hostBox();
 const expectedX=Math.floor(host.width/100)+1,expectedY=Math.floor(host.height/100)+1;
 assert(c.x===expectedX&&c.y===expectedY,'Label counts '+JSON.stringify(c)+', expected x '+expectedX+' and y '+expectedY);
 const last=Math.floor(host.width/100)*100;
 const labels=await page.evaluate(()=>[...document.querySelectorAll('.canvas-rulers-ruler--x .canvas-rulers-label')].map(l=>l.textContent));
 assert(labels[0]==='0'&&labels[labels.length-1]===String(last),'X labels run '+labels[0]+' to '+labels[labels.length-1]+', expected 0 to '+last);
 assert(await page.evaluate(()=>document.querySelector('.canvas-rulers').parentElement===window.rulersFixture.host),'Rulers are not mounted in the host');
});

await check('the strips are named buttons, labels are hidden, and only the strips take pointers',async()=>{
 const info=await page.evaluate(()=>{const r=document.querySelector('.canvas-rulers'),s=document.querySelector('.canvas-rulers-ruler--x');return {container:getComputedStyle(r).pointerEvents,strip:getComputedStyle(s).pointerEvents,role:s.getAttribute('role'),tab:s.tabIndex,name:s.getAttribute('aria-label'),labelsHidden:document.querySelector('.canvas-rulers-labels').getAttribute('aria-hidden')};});
 assert(info.container==='none'&&info.strip==='auto'&&info.role==='button'&&info.tab===0&&/horizontal guide/.test(info.name)&&info.labelsHidden==='true','Rulers semantics '+JSON.stringify(info));
 const host=await hostBox();
 const hitAt=(x,y)=>page.evaluate(([x,y])=>{const el=document.elementFromPoint(x,y);return el?.closest('.canvas-rulers-ruler')?'strip':(el?.tagName??'none');},[x,y]);
 assert(await hitAt(host.x+300,host.y+5)==='strip','The top ruler strip does not take pointers');
 assert(await hitAt(host.x+300,host.y+100)!=='strip','A strip covers the canvas below the top ruler');
});

await check('dragging out of the top ruler draws a red guide that the object snaps to',async()=>{
 await open();
 const host=await hostBox();
 await page.mouse.move(host.x+300,host.y+5);await page.mouse.down();
 await page.mouse.move(host.x+300,host.y+100,{steps:4});await page.mouse.move(host.x+300,host.y+200,{steps:4});await page.mouse.up();
 const guide=await page.evaluate(()=>{const g=document.querySelectorAll('.canvas-rulers-guide--horizontal');return {count:g.length,color:g[0]?getComputedStyle(g[0]).backgroundColor:null,top:g[0]?parseFloat(g[0].style.top):null};});
 assert(guide.count===1&&guide.color==='rgb(217, 45, 32)'&&near(guide.top,200,1),'Guide after drag: '+JSON.stringify(guide));
 // The rectangle's top edge starts 3px below the guide, inside the 6px snap distance, so it lands on the guide.
 const rect=await boxOf('#rect');
 const dy=(host.y+203)-rect.top;
 const cx=rect.left+rect.width/2,cy=rect.top+rect.height/2;
 await page.mouse.move(cx,cy);await page.mouse.down();
 await page.mouse.move(cx,cy+dy/2,{steps:3});await page.mouse.move(cx,cy+dy,{steps:3});await page.mouse.up();
 const after=await boxOf('#rect');
 assert(near(after.top,host.y+200,1.5),'Rectangle top '+(after.top-host.y)+' did not snap to the guide at 200');
});

await check('dropping a guide back on its ruler removes it, and clearGuides removes them all',async()=>{
 await open();
 const host=await hostBox();
 await page.mouse.move(host.x+5,host.y+200);await page.mouse.down();
 await page.mouse.move(host.x+150,host.y+200,{steps:4});await page.mouse.up();
 assert((await page.evaluate(()=>document.querySelectorAll('.canvas-rulers-guide--vertical').length))===1,'The left ruler did not create a vertical guide');
 await page.mouse.move(host.x+150,host.y+200);await page.mouse.down();
 await page.mouse.move(host.x+5,host.y+200,{steps:4});await page.mouse.up();
 assert((await page.evaluate(()=>document.querySelectorAll('.canvas-rulers-guide').length))===0,'Dropping the guide on the ruler did not remove it');
 await page.mouse.move(host.x+300,host.y+5);await page.mouse.down();
 await page.mouse.move(host.x+300,host.y+120,{steps:3});await page.mouse.up();
 await page.evaluate(()=>window.rulersFixture.rulers.clearGuides());
 assert((await page.evaluate(()=>document.querySelectorAll('.canvas-rulers-guide').length))===0,'clearGuides left guide lines');
});

await check('the selection span follows the selected object on both rulers',async()=>{
 await open();
 await page.evaluate(()=>window.rulersFixture.canvas.select(window.rulersFixture.rect));
 await page.waitForFunction(()=>!document.querySelector('.canvas-rulers-ruler--x .canvas-rulers-span').hidden);
 const g=await page.evaluate(()=>window.rulersFixture.canvas.getGuides().selection);
 assert(g,'getGuides() reports no selection');
 assert(near(g.left,400,2)&&near(g.top,250,2),'Selection box not at the object: '+JSON.stringify(g));
 const span=await page.evaluate(()=>{const x=document.querySelector('.canvas-rulers-ruler--x .canvas-rulers-span'),y=document.querySelector('.canvas-rulers-ruler--y .canvas-rulers-span');return {left:parseFloat(x.style.left),width:parseFloat(x.style.width),top:parseFloat(y.style.top),height:parseFloat(y.style.height)};});
 assert(near(span.left,g.left)&&near(span.width,g.right-g.left)&&near(span.top,g.top)&&near(span.height,g.bottom-g.top),'Span '+JSON.stringify(span)+' does not match guides '+JSON.stringify(g));
});

await check('snap marks show on the rulers during a real drag and clear after release',async()=>{
 await open();
 const rect=await boxOf('#rect'),text=await boxOf('#text');
 const from={x:rect.left+rect.width/2,y:rect.top+rect.height/2};
 const to={x:from.x+(text.left+2-rect.left),y:from.y};
 await page.mouse.move(from.x,from.y);await page.mouse.down();
 await page.mouse.move((from.x+to.x)/2,from.y,{steps:4});await page.mouse.move(to.x,to.y,{steps:4});
 await page.waitForFunction(()=>!document.querySelector('.canvas-rulers-ruler--x .canvas-rulers-mark').hidden);
 const markX=await page.evaluate(()=>document.querySelector('.canvas-rulers-ruler--x .canvas-rulers-mark').getBoundingClientRect().left);
 await page.mouse.up();
 assert(near(markX,text.left,3),'X snap mark at '+markX+', expected the text edge at '+text.left);
 await page.waitForFunction(()=>document.querySelector('.canvas-rulers-ruler--x .canvas-rulers-mark').hidden);
});

await check('keyboard adds, moves and removes guides without moving the selected object',async()=>{
 await open();
 const host=await hostBox();
 await page.evaluate(()=>window.rulersFixture.canvas.select(window.rulersFixture.rect));
 await page.locator('.canvas-rulers-ruler--x').focus();
 await page.keyboard.press('Enter');
 const added=await page.evaluate(()=>({cls:document.activeElement.className,value:document.activeElement.getAttribute('aria-valuenow'),role:document.activeElement.getAttribute('role')}));
 const middle=String(Math.round(host.height/2));
 assert(added.cls.includes('canvas-rulers-guide--horizontal')&&added.role==='separator'&&added.value===middle,'Enter did not add a centred horizontal guide: '+JSON.stringify(added));
 const before=await boxOf('#rect');
 await page.keyboard.press('ArrowDown');await page.keyboard.press('Shift+ArrowDown');
 const moved=await page.evaluate(()=>document.activeElement.getAttribute('aria-valuenow'));
 assert(moved===String(Math.round(host.height/2)+11),'Arrow keys left the guide at '+moved+', expected '+(Math.round(host.height/2)+11));
 const after=await boxOf('#rect');
 assert(near(after.left,before.left,0.5)&&near(after.top,before.top,0.5),'Guide arrow keys moved the selected object');
 await page.keyboard.press('Delete');
 const back=await page.evaluate(()=>({cls:document.activeElement.className,guides:document.querySelectorAll('.canvas-rulers-guide').length}));
 assert(back.guides===0&&back.cls.includes('canvas-rulers-ruler--x'),'Delete did not remove the guide and return focus to its ruler: '+JSON.stringify(back));
});

await check('ticks follow pan and zoom: every label sits its distance from the world origin',async()=>{
 await open('?camera=1');
 const origin=()=>page.evaluate(()=>{const c=window.rulersFixture.canvas.getCamera();return {x:-c.x*c.scale,y:-c.y*c.scale,scale:c.scale};});
 const labelsOn=axis=>page.evaluate(axis=>[...document.querySelectorAll('.canvas-rulers-ruler--'+axis+' .canvas-rulers-label')].map(l=>({text:parseFloat(l.textContent),pos:parseFloat(axis==='x'?l.style.left:l.style.top)})),axis);
 const verify=async step=>{
  const o=await origin();
  for(const axis of ['x','y']){
   const labels=await labelsOn(axis), at=axis==='x'?o.x:o.y;
   assert(labels.length>0,step+': no '+axis+' labels');
   for(const l of labels) assert(near(l.text,l.pos-at,0.5),step+': '+axis+' label '+l.text+' sits at '+l.pos+' but the world origin is at '+at);
  }
  return o;
 };
 const start=await verify('start');
 await page.evaluate(()=>window.rulersFixture.canvas.execute('camera',{x:-50,y:-30}));
 const panned=await verify('after pan');
 assert(near(panned.x,50,0.5)&&near(panned.y,30,0.5),'Pan did not move the origin to 50,30: '+JSON.stringify(panned));
 const zeroAt=await page.evaluate(()=>{const l=[...document.querySelectorAll('.canvas-rulers-ruler--x .canvas-rulers-label')].find(el=>el.textContent==='0');return l?parseFloat(l.style.left):null;});
 assert(zeroAt!==null&&near(zeroAt,50,0.5),'The 0 label is not at the panned origin: '+zeroAt);
 await page.evaluate(()=>window.rulersFixture.canvas.execute('zoom',{to:2,around:{x:100,y:100}}));
 const zoomed=await verify('after zoom');
 assert(near(zoomed.scale,2,0.001)&&zoomed.x!==panned.x,'Zoom did not change the scale and origin: '+JSON.stringify(zoomed));
});

await check('rulers mount with the camera off and on',async()=>{
 await open();
 assert((await counts()).rulers===1,'Camera off: no rulers');
 await open('?camera=1');
 const c=await counts();assert(c.rulers===1&&c.x>0&&c.y>0,'Camera on: rulers '+JSON.stringify(c));
 assert(await page.evaluate(()=>window.rulersFixture.camera===true),'The camera fixture did not load its camera host');
});

await check('the left ruler stays on the host left and the top ruler on the top in RTL',async()=>{
 await open();
 await page.evaluate(()=>{document.documentElement.dir='rtl';});
 const host=await hostBox(),y=await boxOf('.canvas-rulers-ruler--y'),x=await boxOf('.canvas-rulers-ruler--x');
 assert(near(y.left,host.x,1),'Left ruler moved in RTL: '+y.left+' vs host '+host.x);
 assert(near(x.top,host.y,1),'Top ruler moved in RTL: '+x.top+' vs host '+host.y);
});

await check('importing the entrypoint mounts nothing',async()=>{
 await open('?rulers=0');
 assert((await counts()).rulers===0,'The fixture without rulers already has rulers');
 const result=await page.evaluate(async()=>{const mod=await import('/rulers.js');return {exports:Object.keys(mod).sort(),mounted:document.querySelectorAll('.canvas-rulers').length};});
 assert(result.mounted===0&&JSON.stringify(result.exports)==='["createCanvasRulers"]','Import mounted or exported '+JSON.stringify(result));
});

await check('destroy removes the rulers, stops guide updates and is safe twice',async()=>{
 await open();
 await page.evaluate(()=>{const f=window.rulersFixture;f.rulers.destroy();f.rulers.destroy();f.canvas.select(f.rect);});
 const c=await counts();assert(c.rulers===0,'Rulers left after destroy: '+c.rulers);
});

errors.push(...await page.evaluate(()=>window.rulersErrors??[]));
assert(errors.length===0,'Page errors: '+errors.join(' | '));
console.log('PASS rulers browser checks: '+passed);
