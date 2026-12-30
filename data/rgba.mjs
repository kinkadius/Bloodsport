import {crc32,inflateSync,deflateSync} from 'node:zlib'

// Browser image loading is all-or-nothing. Catch damaged exports at build time.
export function validatePng(sheet,check) {
  check(sheet.length>=45 && sheet.subarray(0,8).toString('hex')==='89504e470d0a1a0a' &&
    sheet.toString('ascii',12,16)==='IHDR' && sheet.readUInt32BE(8)===13,'sprite sheet')
  const width=sheet.readUInt32BE(16),height=sheet.readUInt32BE(20)
  check(width && height && width*height<=33554432 && sheet.subarray(24,29).toString('hex')==='0806000000',
    'sprite sheet dimensions or format (use non-interlaced RGBA8)')
  const blocks=[]
  let end=false
  for(let i=8;i<sheet.length;) {
    check(!end && i+12<=sheet.length,'PNG length')
    const stop=i+8+sheet.readUInt32BE(i)
    check(stop+4<=sheet.length && crc32(sheet.subarray(i+4,stop))===sheet.readUInt32BE(stop),'PNG chunk')
    const type=sheet.toString('ascii',i+4,i+8)
    if(type==='IDAT')blocks.push(sheet.subarray(i+8,stop))
    if(type==='IEND')end=stop===i+8
    i=stop+4
  }
  check(end && blocks.length,'PNG data')
  const stride=width*4+1
  const pixels=inflateSync(Buffer.concat(blocks),{maxOutputLength:stride*height})
  check(pixels.length===stride*height,'PNG rows')
  for(let i=0;i<pixels.length;i+=stride)check(pixels[i]<=4,'PNG filter')
  return {width,height,rows:pixels}
}

// Decode the five PNG row filters without premultiplying alpha or changing
// the RGB bytes under transparent pixels. The atlas and cels are RGBA8.
function paeth(a,b,c) {
  const p=a+b-c, da=Math.abs(p-a), db=Math.abs(p-b), dc=Math.abs(p-c)
  return da<=db && da<=dc?a:db<=dc?b:c
}

export function decodePng(bytes,name) {
  const {width,height,rows}=validatePng(bytes,(ok,why)=>{
    if(!ok)throw Error(name+': invalid '+why)
  })
  const stride=width*4, pixels=Buffer.alloc(stride*height)
  let src=0,dst=0
  for(let y=0;y<height;y++) {
    const filter=rows[src++]
    for(let x=0;x<stride;x++,dst++) {
      const a=x<4?0:pixels[dst-4]
      const b=y===0?0:pixels[dst-stride]
      const c=x<4||y===0?0:pixels[dst-stride-4]
      const predict=filter===0?0:filter===1?a:filter===2?b:filter===3?(a+b)>>1:paeth(a,b,c)
      pixels[dst]=rows[src++]+predict
    }
  }
  return {width,height,pixels}
}

function chunk(tag,body) {
  const bytes=Buffer.alloc(12+body.length)
  bytes.writeUInt32BE(body.length)
  bytes.write(tag,4,'ascii')
  body.copy(bytes,8)
  bytes.writeUInt32BE(crc32(bytes.subarray(4,-4)),bytes.length-4)
  return bytes
}

export function encodePng({width,height,pixels}) {
  const header=Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height,4)
  header[8]=8
  header[9]=6
  // Sub filter, one complete scanline at a time.
  const stride=width*4, rows=Buffer.alloc((stride+1)*height)
  let dst=0
  for(let y=0;y<height;y++) {
    rows[dst++]=1
    for(let x=0;x<stride;x++) {
      const i=y*stride+x
      rows[dst++]=pixels[i]-(x<4?0:pixels[i-4])
    }
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))])
}
