const feed=document.querySelector('video')
if(window.opener?.attachCall&&window.opener.origin===window.origin){
  window.opener.attachCall(window,feed)
  window.addEventListener('keydown',e=>{
    if(e.shiftKey&&e.key==='Escape')window.opener?.stopRoomCastScreens?.()
  })
  window.addEventListener('pagehide',()=>{window.opener?.detachCall?.(window)})
}else window.close()
