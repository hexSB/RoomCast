// Two temporary, silent browser tabs for exercising actual tab capture.
// The images are generated here. No files or real desktop content are read.
export async function sampleTab(context,second){
  const tab=await context.newPage()
  await tab.setViewportSize({width:1280,height:720})
  await tab.setContent('<title>RoomCast generated source</title><body style="margin:0;overflow:hidden"><canvas width="1280" height="720" style="width:100vw;height:100vh"></canvas></body>')
  await tab.evaluate(second=>{
    const c=document.querySelector('canvas').getContext('2d')
    const box=(x,y,w,h,col,r=0)=>{c.fillStyle=col;c.beginPath();c.roundRect(x,y,w,h,r);c.fill()}
    const dot=(x,y,r,col)=>{c.fillStyle=col;c.beginPath();c.arc(x,y,r,0,Math.PI*2);c.fill()}
    const text=(x,y,s,n,color='#ddecff',font='Arial')=>{c.font='600 '+n+'px '+font;c.fillStyle=color;c.fillText(s,x,y)}
    const ramp=(x,y,X,Y,colors)=>{const g=c.createLinearGradient(x,y,X,Y);colors.forEach((s,i)=>g.addColorStop(i/(colors.length-1),s));return g}
    const path=(coords,col)=>{
      c.beginPath();coords.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fillStyle=col;c.fill()
    }
    const {sin,cos,PI,abs}=Math
    let seed=2124
    const rand=()=>((seed=seed*16807%2147483647)/2147483647)
    if(!second){
      // A flat color study on a drawn canvas, with a moving selection cursor.
      box(0,0,1280,720,ramp(0,0,0,390,['#0088af','#30d8d8','#ffdda3']))
      dot(782,290,185,ramp(0,105,0,410,['#fffad3','#ffb35f','#ff6263']))
      for(let j=0;j<17;j++) {
        let x=rand()*1280,y=rand()*300+60
        box(x-111,y,150*rand()+20,3+rand()*5,'#ffe8bd9e',5)
      }
      for(let i=0;i<4;i++){
        const pts=[]
        for(let x=-10;x<=1290;x+=14){
          const h=370+i*30-(122-i*14)*sin(x*.0052+.5*i+.9)-rand()*15-18*sin(x*.031+i)
          pts.push([x,h])
        }
        path([...pts,[1290,530],[-10,530]],['#5c9aab','#368294','#0e637c','#044e69'][i])
      }
      box(0,435,1280,285,ramp(0,435,0,720,['#88e4cd','#11c9c6','#007e9e']))
      for(let i=0;i<610;i++){
        let y=437+rand()*278,x=rand()*1310-30
        box(x,y,rand()*53+6,rand()*5+.5,abs(x-740)<rand()*190?'#fff7bbaa':rand()>.4?'#edffff5f':'#00627b44',6)
      }
      const boat=(x,y,v)=>{
        c.save();c.translate(x,y);c.scale(v,v)
        path([[-81,-11],[77,-11],[58,6],[-64,6]],'#042a51')
        box(5,-160,3,152,'#103e58')
        path([[-76,-22],[1,-154],[1,-22]],'#fffbe7')
        path([[13,-22],[13,-141],[56,-22]],'#ff8f52')
        box(-85,12,158,5,'#daffff',5);c.restore()
      }
      boat(814,554,1.07);boat(509,487,.37)
      for(let i=0;i<8;i++){
        const x=274+i*34,y=114+sin(i)*24
        path([[x-14,y-5],[x,y],[x+12,y-6],[x,y+5]],'#164365')
      }
      path([[0,350],[74,403],[140,473],[240,489],[336,543],[289,585],[458,641],[576,695],[625,720],[0,720]],'#062a44')
      path([[1280,474],[1100,563],[1122,581],[997,633],[885,683],[862,720],[1280,720]],'#064158')
      for(let i=0;i<76;i++){
        let x=rand()*364,y=392+.76*x,h=rand()*107+45
        path([[x-22,y],[x,y-h],[x+24,y]],'#062a44')
      }
      box(0,0,1280,46,'#102130');text(561,30,'Cove    /    100%',19)
      for(const [i,color] of ['#eb7264','#ffb967','#48d5ab'].entries())dot(26+26*i,22,8,color)
      box(19,99,58,358,'#112132ee',18)
      for(let j=0;j<7;j++)text(37,141+47*j,['↖','✎','◉','T','◆','◫','✦'][j],25,j?'#e5f6fc':'#6ef9cb')
      box(373,634,534,67,'#111e30ee',22)
      for(const [i,color] of ['#062a44','#04667a','#00adc3','#4ce5cd','#acecd7','#fffbe7','#ffc86a','#ff8850','#e55552'].entries())dot(413+57*i,668,20,color)
      const background=c.getImageData(0,0,1280,720)
      setInterval(()=>{
        c.putImageData(background,0,0)
        const t=performance.now()/1000,x=649+266*cos(t*1.12),y=360+122*sin(t*1.47)
        path([[x,y],[x+10,y+35],[x+18,y+21],[x+33,y+20]],'#101a2c');c.strokeStyle='white';c.lineWidth=3;c.stroke()
      },90)
    }else{
      function draw(){
        const t=performance.now()/1000
        box(0,0,1280,720,'#13142a')
        box(0,0,1280,75,'#1f203a')
        for(const [i,color] of ['#ff8581','#ecc56c','#6bdcb7'].entries())dot(27+i*25,35,8,color)
        text(136,48,'Signal',32,'#f5f3ff')
        text(995,46,'S   T   E   R   E   O',18,'#aeb2ce')
        dot(1208,37,11,'#7addb0')
        box(45,102,1188,388,ramp(0,110,0,424,['#38257e','#222553']),20)
        for(let i=0;i<28;i++)box(61+i*43,125,1,350,'#ffffff19')
        for(let i=0;i<8;i++)box(62,141+i*46,1145,1,'#ffffff19')
        const colors=ramp(0,0,1232,0,['#ef81ef','#a57afe','#56bdff','#55f5d9'])
        for(let i=0;i<150;i++){
          const x=70+i*7.6
          const h=11+Math.pow(.5+.5*sin(x*.019-t*3),1.9)*(110+42*sin(x*.046+t))*(.52+.48*abs(cos(7.31*i+t)))
          box(x,297-h,5.4,2*h,colors,4)
        }
        box(76+1128*((t*.16)%1),120,3,349,'#ffffffee')
        for(let i=0;i<4;i++){
          const x=46+i*302
          box(x,517,282,163,'#242744',18)
          text(x+20,557,['ATTACK','RELEASE','MIX','OUTPUT'][i],20,'#c4bee6')
          for(let j=0;j<22;j++){
            let h=18+57*abs(sin(j*.18+1.91*i+t*1.36))
            box(x+24+j*11,653-h,7,h,i%2?'#53d3e9':'#b58afb',4)
          }
        }
      }
      draw();setInterval(draw,67)
    }
  },second)
  return tab
}
