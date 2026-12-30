// Wide square arcade capitals. Rows are five-bit masks, top to bottom.
const alphabet={
 A:[14,17,17,31,17,17,17],B:[30,17,17,30,17,17,30],C:[15,16,16,16,16,16,15],
 D:[30,17,17,17,17,17,30],E:[31,16,16,30,16,16,31],F:[31,16,16,30,16,16,16],
 G:[15,16,16,23,17,17,14],H:[17,17,17,31,17,17,17],I:[14,4,4,4,4,4,14],
 J:[7,2,2,2,2,18,12],K:[17,18,20,24,20,18,17],L:[16,16,16,16,16,16,31],
 M:[17,27,31,21,17,17,17],N:[17,25,25,21,19,19,17],O:[14,17,17,17,17,17,14],
 P:[30,17,17,30,16,16,16],Q:[14,17,17,17,21,18,13],R:[30,17,17,30,20,18,17],
 S:[15,16,16,14,1,1,30],T:[31,4,4,4,4,4,4],U:[17,17,17,17,17,17,14],
 V:[17,17,17,17,17,10,4],W:[17,17,17,21,31,27,17],X:[17,17,10,4,10,17,17],
 Y:[17,17,10,4,4,4,4],Z:[31,1,2,4,8,16,31],0:[14,17,17,17,17,17,14],
 1:[4,12,4,4,4,4,14],2:[30,1,1,14,16,16,31],3:[30,1,1,14,1,1,30],
 4:[18,18,18,31,2,2,2],5:[31,16,16,30,1,1,30],6:[14,16,16,30,17,17,14],
 7:[31,1,2,4,8,8,8],8:[14,17,17,14,17,17,14],9:[14,17,17,15,1,1,14],
 '/':[1,1,2,4,8,16,16],'!':[4,4,4,4,4,0,4],'-':[0,0,0,31,0,0,0],'.':[0,0,0,0,0,0,4]
}
function type(s,x,y,size,opts={}) {
  const {ink=red, weight=.17,slant=0,align=0,space=1.65,pen=ctx}=opts
  const width=(s.length*(5+space)-space+weight)*size
  pen.save()
  pen.translate(x-align*width,y)
  pen.transform(1,0,-slant,1,slant*3.5*size,0)
  pen.fillStyle=ink
  for(const ch of s) {
    const glyph=alphabet[ch]
    if(glyph) glyph.forEach((line,i)=>{
      for(let j=0;j<5;++j) if(line&(16>>j))
        pen.fillRect(j*size,i*size,size*(1+weight),size+.32)
    })
    pen.translate(size*(5+space),0)
  }
  pen.restore()
}
const brand=$('title').getContext('2d')
brand.fillStyle=red
for(let i=0;i<3;i++) {
  const x=4+i*20
  brand.beginPath()
  brand.moveTo(x,64);brand.lineTo(x+24,5);brand.lineTo(x+40,5)
  brand.lineTo(x+13,64);brand.fill()
}
type('BLOODSPORT',100,7,7.5,{slant:.28,space:1.65,weight:.92,pen:brand})
const names=payload.roster.map(r=>r.name.toUpperCase())
function hudSide(f,second,local=false) {
  ctx.save()
  if(second) {ctx.translate(W,0);ctx.scale(-1,1)}
  const fighter=payload.roster[f.id]
  const life=Math.max(0,f.hp)/fighter.health
  // Inward-draining life, delayed damage, and two round markers.
  poly(black,31,56,589,56,559,99,53,99)
  poly(red,35,59,583,59,558,95,55,95)
  poly(black,39,61,579,61,556,93,56,93)
  ctx.save()
  ctx.beginPath()
  ctx.moveTo(59,64);ctx.lineTo(574,64);ctx.lineTo(554,90);ctx.lineTo(59,90)
  ctx.closePath();ctx.clip()
  box(59,64,516,26,'#300000')
  box(575-516*f.trail/fighter.health,64,516,26,'#940000')
  box(575-516*life,64,516,26)
  for(let n=1;n<10;n++) box(575-n*51.6,64,2,26,'#0005')
  ctx.restore()
  for(let j=0;j<3;j++){
    let x=44+10*j
    poly(black,x,63,x+4,63,x+20,91,x+16,91)
  }
  for(let j=0;j<2;j++) {
    const x=542-24*j
    poly(red,x,101,x+10,111,x,121,x-10,111)
    if(j>=f.wins) poly(black,x,104,x+7,111,x,118,x-7,111)
  }
  const tag=second?(local?'2P':'CPU'):'1P', tagW=second?65:50
  poly(red,50,27,50+tagW,27,43+tagW,50,43,50)
  if(second)ctx.setTransform(1,0,0,1,0,0)
  type(tag,second?1280-47-tagW/2:47+tagW/2,31,2.05,{ink:black,weight:.55,slant:second?-.2:.2,align:.5})
  type(names[f.id],second?1280-63-tagW:63+tagW,19,Math.min(4.5,60/names[f.id].length),{weight:.83,slant:.25,align:+second})
  if(second){ctx.translate(W,0);ctx.scale(-1,1)}
  // Anchor geometry to the outside edge, but always read labels left to right.
  const label=(s,x,y,size,align=0,ink=red)=>{
    ctx.save()
    if(second)ctx.setTransform(1,0,0,1,0,0)
    type(s,second?W-x:x,y,size,{align:second?1-align:align,ink,weight:.33,slant:.13})
    ctx.restore()
  }
  const dizzy=f.dizzy>0, full=dizzy||f.dizzy_pending
  const stun=full?1:f.stun_gauge/f.stun_limit
  poly(black,53,98,369,98,352,123,68,123)
  if(full)box(69,101,70,19)
  label(dizzy?'DIZZY':'STUN',104,104,1.8,.5,full?black:red)
  box(148,105,192,10,'#510000')
  box(148,105,192*stun,10)
  for(let j=1;j<8;j++)box(148+j*24,105,2,10,black)

  // A synthetic Practice book can borrow these sprites without their moves.
  const packaged=f.book===fighter.book
  const art=packaged?fighter.arts[f.art]:null, ex=packaged?fighter.exCost:0
  const stocks=art?.stocks||1, capacity=art?.capacity||fighter.meterCapacity
  const ready=art?Math.floor(f.meter/art.cost):0
  const title=art?art.name.toUpperCase():'METER'
  poly(black,27,623,368,623,349,705,27,705)
  label(title,50,632,Math.min(2.35,26/title.length))
  if(art) {
    if(ready)poly(red,235,628,354,628,348,651,229,651)
    label('STOCK '+ready+'/'+stocks,292,633,1.8,.5,ready?black:red)
  }
  // A separate segment per stock makes an EX spend across a stock boundary visible.
  ctx.save()
  ctx.transform(1,0,-.4,1,50,656)
  const step=300/stocks
  for(let i=0;i<stocks;i++) {
    const x=i*step, width=step-5
    box(x,0,width,20)
    box(x+2,2,width-4,16,black)
    box(x+4,4,width-8,12,'#460000')
    const fill=Math.max(0,Math.min(1,f.meter*stocks/Math.max(1,capacity)-i))
    box(x+4,4,(width-8)*fill,12)
  }
  ctx.restore()
  label(f.meter+'/'+capacity,45,684,1.85)
  if(art)label('SA '+art.cost,193,684,1.85,.5)
  if(ex) {
    const funded=f.meter>=ex
    if(funded)poly(red,258,681,339,681,333,700,252,700)
    label('EX '+ex,296,684,1.85,.5,funded?black:red)
  }
  ctx.restore()
}
function hud(players,time,round,training,local=false) {
  hudSide(players[0],false);hudSide(players[1],true,local)
  poly(black,561,13,719,13,710,52,675,104,605,104,570,52)
  type(String(time).padStart(2,'0'),640,26,9,{weight:.63,space:1.55,slant:.12,align:.5})
  poly(black,551,108,729,108,719,137,561,137)
  type(training?'PRACTICE':'ROUND '+String(round).padStart(2,'0'),640,115,2,{align:.5,space:2.1,weight:.36})
}
function promptPlay(t,prompt='PRESS START') {
  poly(black,443,641,837,641,813,697,467,697)
  type(prompt,640,658,2.7,{align:.5,weight:.46,space:2.2})
  for(const dir of [-1,1]){
    ctx.save()
    ctx.translate(640,669)
    ctx.scale(dir,1)
    for(let n=0;n<2;n++) {
      const x=149+n*14
      poly(color(176+78*Math.sin(t*.09+n)),x,-11,x+7,-11,x-1,0,x+7,11,x,11,x-8,0)
    }
    ctx.restore()
  }
}
