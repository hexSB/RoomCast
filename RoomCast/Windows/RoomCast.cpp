// RoomCast.exe shows the studio in a WebView2 window. The page and this program talk with small JSON
// messages. Pictures travel in shared buffers: "camera" from the page, "webcam" for tracking.
#include <windows.h>
#include <WebView2.h>
#include <dwmapi.h>
#include <shlwapi.h>
#include <algorithm>
#include <cstdio>
#include <cstring>
#include <iterator>
#include <string>
#include "camera.h"
#if __has_include("tracker.h")
#include "tracker.h"
#define TRACKER
#endif
using std::wstring;

static const wchar_t Origin[]=L"https://roomcast.example/"; // This name can never exist on the internet.
static const wchar_t Flags[]=
    L"--disable-backgrounding-occluded-windows --disable-renderer-backgrounding "
    L"--disable-background-timer-throttling --disable-background-networking";
static const UINT ArrivedMessage=WM_APP,TrackMessage=WM_APP+1;

struct Window {
    HWND handle=nullptr;
    ICoreWebView2Controller *controller=nullptr;
    ICoreWebView2 *web=nullptr;
};
static Window studio,call;
static ICoreWebView2Environment12 *environment;
static int show; // How Windows asked us to start

static wstring beside(const wchar_t *name) {
    wchar_t path[MAX_PATH*4];
    DWORD size=GetModuleFileNameW(nullptr,path,std::size(path));
    wstring full(path,size);
    return full.substr(0,full.find_last_of(L'\\')+1)+name;
}

static void focus(HWND window) {
    if (IsIconic(window)) ShowWindow(window,SW_RESTORE);
    SetForegroundWindow(window);
}

static void complain(const wchar_t *text) { MessageBoxW(studio.handle,text,L"RoomCast",MB_ICONERROR); }

// Turns a lambda into a WebView2 callback. It lives as long as the program.
template<class I,class F,class A,class B> struct Callback final : I {
    F call;
    Callback(F f) : call(f) {}
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void **out) override {
        *out=id==IID_IUnknown?this:nullptr;
        return *out?S_OK:E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return 1; }
    ULONG STDMETHODCALLTYPE Release() override { return 1; }
    HRESULT STDMETHODCALLTYPE Invoke(A a,B b) override { call(a,b); return S_OK; }
};
template<class I,class F,class A,class B> static I *wrap(F f,HRESULT (STDMETHODCALLTYPE I::*)(A,B)) { return new Callback<I,F,A,B>(f); }
template<class I,class F> static I *on(F f) { return wrap<I>(f,&I::Invoke); }

static void post(const wstring &json) { if (studio.web) studio.web->PostWebMessageAsJson(json.c_str()); }

static const wchar_t *field(const wstring &json,const wchar_t *name) {
    size_t at=json.find(L"\""+wstring(name)+L"\":");
    return at==wstring::npos?L"":json.c_str()+at+wcslen(name)+3;
}
static double number(const wstring &json,const wchar_t *name) { return wcstod(field(json,name),nullptr); }

static uint8_t *share(size_t size,const wchar_t *info,ICoreWebView2SharedBuffer **buffer) {
    ICoreWebView2_17 *web=nullptr;
    BYTE *data=nullptr;
    if (FAILED(studio.web->QueryInterface(IID_ICoreWebView2_17,(void **)&web))) return nullptr;
    if (FAILED(environment->CreateSharedBuffer(size,buffer)) || FAILED((*buffer)->get_Buffer(&data)) ||
        FAILED(web->PostSharedBufferToScript(*buffer,COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE,info))) data=nullptr;
    web->Release();
    return data;
}
static void unshare(ICoreWebView2SharedBuffer *&buffer) {
    if (buffer) { buffer->Close(); buffer->Release(); }
    buffer=nullptr;
}

// ---- Camera ----

static const int PageSlots=2;
static ICoreWebView2SharedBuffer *cameraBuffer;
static uint8_t *cameraPage; // The page's pictures, then one flag for each: 1 while it waits to be copied.
static Frames *frames;
static HANDLE map,live,arrived,arrivedWait,next[2];

static bool watched() {
    HANDLE any=OpenEventW(SYNCHRONIZE,FALSE,SHARED("Watching"));
    // An app that runs as administrator keeps its event to itself.
    if (!any) return GetLastError()==ERROR_ACCESS_DENIED;
    CloseHandle(any);
    return true;
}
static void postWatch(bool on) { post(on?L"{\"type\":\"camera-watch\",\"on\":true}":L"{\"type\":\"camera-watch\",\"on\":false}"); }

static void cameraStop() {
    if (arrivedWait) UnregisterWaitEx(arrivedWait,INVALID_HANDLE_VALUE);
    arrivedWait=nullptr;
    if (frames) ReleaseMutex(live);
    if (frames) UnmapViewOfFile(frames);
    frames=nullptr;
    for (HANDLE *h:{&map,&live,&arrived,&next[0],&next[1]}) { if (*h) CloseHandle(*h); *h=nullptr; }
    unshare(cameraBuffer);
    cameraPage=nullptr;
}

static const wchar_t *cameraOpen() {
    HKEY key=nullptr;
    // The installer registers the camera under this class. See camera.cpp.
    if (RegOpenKeyExW(HKEY_CLASSES_ROOT,L"CLSID\\{81F69FF9-3FC3-45DA-9D0E-C710ED9E3562}",0,KEY_READ,&key)) return L"missing";
    RegCloseKey(key);
    map=CreateFileMappingW(INVALID_HANDLE_VALUE,nullptr,PAGE_READWRITE,0,sizeof(Frames),SHARED("Frames"));
    next[0]=CreateEventW(nullptr,TRUE,FALSE,SHARED("Next0"));
    next[1]=CreateEventW(nullptr,TRUE,FALSE,SHARED("Next1"));
    arrived=CreateEventW(nullptr,FALSE,FALSE,SHARED("Arrived"));
    live=CreateMutexW(nullptr,FALSE,SHARED("Live"));
    if (!map || !next[0] || !next[1] || !arrived || !live) return L"failed";
    // An app may hold this for a moment to check whether RoomCast is on.
    DWORD held=WaitForSingleObject(live,1000);
    if (held!=WAIT_OBJECT_0 && held!=WAIT_ABANDONED) return L"failed";
    frames=(Frames *)MapViewOfFile(map,FILE_MAP_WRITE,0,0,sizeof(Frames));
    if (!frames) { ReleaseMutex(live); return L"failed"; }
    cameraPage=share(PageSlots*Frames::Size+PageSlots,L"{\"name\":\"camera\"}",&cameraBuffer);
    if (!cameraPage) return L"failed";
    RegisterWaitForSingleObject(&arrivedWait,arrived,[](void *,BOOLEAN) { PostMessageW(studio.handle,ArrivedMessage,0,0); },
        nullptr,INFINITE,WT_EXECUTEINWAITTHREAD);
    return L"live";
}

static void cameraStart() {
    cameraStop();
    wstring state=cameraOpen();
    if (state!=L"live") cameraStop();
    post(L"{\"type\":\"camera-state\",\"state\":\""+state+L"\"}");
    if (frames) postWatch(watched());
}

static void cameraFrame(int slot) {
    if (!frames || slot<0 || slot>=PageSlots) return;
    LONG64 n=frames->count+1;
    memcpy(frames->picture[n%Frames::Slots],cameraPage+(size_t)slot*Frames::Size,Frames::Size);
    InterlockedExchange64(&frames->count,n);
    ResetEvent(next[(n+1)&1]);
    SetEvent(next[n&1]);
    __atomic_store_n(cameraPage+PageSlots*Frames::Size+slot,0,__ATOMIC_RELEASE);
    if (!watched()) postWatch(false);
}

// ---- Keyboard and mouse activity ----

static double wheelAt=-1,keyAt=-1,leftAt=-1,rightAt=-1;
static wstring deskSent;
static bool deskOn,deskTimer;
static double seconds() { return GetTickCount64()/1000.; }

static void desk(bool on) {
    DWORD flags=on?RIDEV_INPUTSINK:RIDEV_REMOVE;
    HWND target=on?studio.handle:nullptr;
    RAWINPUTDEVICE devices[]={{1,2,flags,target},{1,6,flags,target}};
    deskOn=RegisterRawInputDevices(devices,2,sizeof(*devices)) && on;
    deskSent.clear();
    wheelAt=keyAt=leftAt=rightAt=-1;
    if (deskOn) SetTimer(studio.handle,1,16,nullptr);
    else KillTimer(studio.handle,1);
    deskTimer=deskOn;
    if (on && !deskOn) post(L"{\"type\":\"desk-off\"}");
}

// Only the time of an event is kept. Key codes are never read.
static void deskInput(HRAWINPUT handle) {
    RAWINPUT input;
    UINT size=sizeof(input);
    if (GetRawInputData(handle,RID_INPUT,&input,&size,sizeof(RAWINPUTHEADER))==(UINT)-1) return;
    if (input.header.dwType==RIM_TYPEKEYBOARD) {
        if (!(input.data.keyboard.Flags&RI_KEY_BREAK)) keyAt=seconds();
    } else if (input.header.dwType==RIM_TYPEMOUSE) {
        USHORT flags=input.data.mouse.usButtonFlags;
        if (flags&(RI_MOUSE_WHEEL|RI_MOUSE_HWHEEL)) wheelAt=seconds();
        if (flags&RI_MOUSE_LEFT_BUTTON_DOWN) leftAt=seconds();
        if (flags&RI_MOUSE_RIGHT_BUTTON_DOWN) rightAt=seconds();
    }
    if (deskOn && !deskTimer) deskTimer=SetTimer(studio.handle,1,16,nullptr);
}

// Runs while something changes. The next input starts it again.
static void deskTick() {
    POINT p{};
    GetCursorPos(&p);
    double now=seconds();
    auto across=[](int at,int from,int size) { return std::clamp((at-from)/(double)std::max(1,size),0.,1.); };
    auto pulse=[now](double at) { return at<0 ? 0. : std::clamp(1-(now-at)/.175,0.,1.); };
    // Hold short taps long enough to animate, like activity.c.
    bool left=GetAsyncKeyState(VK_LBUTTON)<0 || now-leftAt<.07;
    bool right=GetAsyncKeyState(VK_RBUTTON)<0 || now-rightAt<.07;
    wchar_t line[192];
    swprintf(line,std::size(line),L"{\"type\":\"desk\",\"x\":%.4f,\"y\":%.4f,\"left\":%ls,\"right\":%ls,\"scroll\":%.2f,\"typing\":%.2f}",
        across(p.x,GetSystemMetrics(SM_XVIRTUALSCREEN),GetSystemMetrics(SM_CXVIRTUALSCREEN)),
        across(p.y,GetSystemMetrics(SM_YVIRTUALSCREEN),GetSystemMetrics(SM_CYVIRTUALSCREEN)),
        left?L"true":L"false",right?L"true":L"false",pulse(wheelAt),pulse(keyAt));
    if (line!=deskSent) post(deskSent=line);
    else if (now-std::max({wheelAt,keyAt,leftAt,rightAt})>.2) {
        KillTimer(studio.handle,1);
        deskTimer=false;
    }
}

// ---- Tracking ----
// tracker.h plugs in here. A thread runs one webcam picture at a time and posts back JSON.

static ICoreWebView2SharedBuffer *webcamBuffer;
#ifdef TRACKER
static const size_t WebcamSize=1920*1080*4;
static uint8_t *webcam;
static HANDLE trackThread;
static DWORD trackId;
struct Shot { int64_t now; int width,height; };

static DWORD WINAPI track(void *hands) {
    auto reply=[](const std::string &json) { PostMessageW(studio.handle,TrackMessage,0,(LPARAM)new wstring(json.begin(),json.end())); };
    bool withHands=hands;
    std::string error;
    MSG message;
    PeekMessageW(&message,nullptr,0,0,PM_NOREMOVE);
    bool open=trackerOpen(beside(L"Studio\\tracker"),error);
    std::string quoted;
    for (char c:error) if (c!='"' && c!='\\' && (unsigned char)c>=32) quoted+=c;
    reply(open?"{\"type\":\"track-ready\"}":"{\"type\":\"track-error\",\"message\":\""+quoted+"\"}");
    while (open && GetMessageW(&message,nullptr,0,0)>0) {
        if (message.message==WM_APP) withHands=message.wParam;
        if (message.message!=WM_APP+1) continue;
        Shot *shot=(Shot *)message.lParam;
        reply(trackerRun(webcam,shot->width,shot->height,shot->now,withHands));
        delete shot;
    }
    if (open) trackerClose();
    return 0;
}
#endif

static void trackStop() {
#ifdef TRACKER
    if (trackThread) {
        // The thread may not have a message queue yet.
        while (!PostThreadMessageW(trackId,WM_QUIT,0,0) && WaitForSingleObject(trackThread,1)==WAIT_TIMEOUT);
        WaitForSingleObject(trackThread,INFINITE);
        CloseHandle(trackThread);
        trackThread=nullptr;
    }
#endif
    unshare(webcamBuffer);
}

static void trackMessage(const wstring &type,const wstring &json) {
#ifdef TRACKER
    bool hands=!wcsncmp(field(json,L"hands"),L"true",4);
    if (type==L"track-start") {
        trackStop();
        webcam=share(WebcamSize,L"{\"name\":\"webcam\"}",&webcamBuffer);
        if (webcam) trackThread=CreateThread(nullptr,0,track,(void *)(intptr_t)hands,0,&trackId);
        if (!trackThread) post(L"{\"type\":\"track-error\",\"message\":\"Tracking could not start.\"}");
    } else if (type==L"track-hands") PostThreadMessageW(trackId,WM_APP,hands,0);
    else if (type==L"track-frame" && trackThread) {
        double width=number(json,L"width"),height=number(json,L"height");
        if (width<1 || height<1 || width*height*4>WebcamSize) return;
        Shot *shot=new Shot{(int64_t)number(json,L"now"),(int)width,(int)height};
        if (!PostThreadMessageW(trackId,WM_APP+1,0,(LPARAM)shot)) delete shot;
    }
#else
    if (type==L"track-start") post(L"{\"type\":\"track-error\",\"message\":\"Native tracking is not built in.\"}");
    (void)json;
#endif
}

// ---- Page ----

// A new, reloaded or crashed page starts with everything off.
static void reset() {
    cameraStop();
    trackStop();
    if (deskOn) desk(false);
}

static void receive(const wstring &json) {
    const wchar_t *start=field(json,L"type");
    wstring type=*start?wstring(start+1,wcscspn(start+1,L"\"")):L"";
    if (type==L"camera-frame") cameraFrame((int)number(json,L"slot"));
    else if (type==L"camera-start") cameraStart();
    else if (type==L"camera-stop") cameraStop();
    else if (type==L"desk-start") desk(true);
    else if (type==L"desk-stop") desk(false);
    else if (type==L"call-focus") focus(call.handle);
    else if (type==L"track-stop") trackStop();
    else trackMessage(type,json);
}

static bool ours(const wstring &url) { return !url.compare(0,std::size(Origin)-1,Origin); }

// The same files, types and protections as Source/server.cjs.
static void serve(ICoreWebView2WebResourceRequestedEventArgs *args) {
    static const wchar_t *types[][2]={{L".js",L"text/javascript; charset=utf-8"},{L".css",L"text/css"},{L".svg",L"image/svg+xml"},
        {L".html",L"text/html; charset=utf-8"},{L".glb",L"model/gltf-binary"},{L".wasm",L"application/wasm"},{L".webp",L"image/webp"},
        {L".bin",L"application/octet-stream"},{L".task",L"application/octet-stream"},{L".json",L"application/json"},{L".txt",L"text/plain"}};
    ICoreWebView2WebResourceRequest *request=nullptr;
    LPWSTR text=nullptr;
    args->get_Request(&request);
    request->get_Uri(&text);
    request->Release();
    wstring url=text,file;
    CoTaskMemFree(text);
    if (ours(url)) file=url.substr(std::size(Origin)-1,url.find_first_of(L"?#")-(std::size(Origin)-1));
    if (file.empty() && ours(url)) file=L"index.html";
    const wchar_t *type=nullptr;
    size_t dot=file.rfind(L'.');
    if (dot!=wstring::npos) for (auto &t:types) if (!file.compare(dot,wstring::npos,t[0])) type=t[1];
    bool plain=file.find(L"..")==wstring::npos &&
        file.find_first_not_of(L"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_./-")==wstring::npos;
    IStream *stream=nullptr;
    if (type && plain) SHCreateStreamOnFileEx(beside((L"Studio\\"+file).c_str()).c_str(),STGM_READ|STGM_SHARE_DENY_WRITE,0,FALSE,nullptr,&stream);
    wstring headers=stream?L"Content-Type: "+wstring(type)+
        L"\r\nCache-Control: no-cache\r\nX-Content-Type-Options: nosniff\r\nCross-Origin-Resource-Policy: same-origin\r\n"
        L"Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob:; "
        L"img-src 'self' data: blob:; media-src 'self' blob:; worker-src 'self'; object-src 'none'; base-uri 'none'; "
        L"frame-ancestors 'none'; form-action 'none'\r\nPermissions-Policy: camera="+(file==L"index.html"?L"(self)":L"()")+
        L", microphone=(), geolocation=(), display-capture="+(file==L"index.html"?L"(self)":L"()")+L"\r\nReferrer-Policy: no-referrer":L"";
    ICoreWebView2WebResourceResponse *response=nullptr;
    environment->CreateWebResourceResponse(stream,stream?200:404,stream?L"OK":L"Not Found",headers.c_str(),&response);
    args->put_Response(response);
    if (response) response->Release();
    if (stream) stream->Release();
}

static HWND openWindow(const wchar_t *type,const wchar_t *title,Window *window,int width,int height) {
    HWND handle=CreateWindowW(type,title,WS_OVERLAPPEDWINDOW,CW_USEDEFAULT,CW_USEDEFAULT,width,height,nullptr,nullptr,GetModuleHandleW(nullptr),nullptr);
    if (!handle) return nullptr;
    window->handle=handle;
    SetWindowLongPtrW(handle,GWLP_USERDATA,(LONG_PTR)window);
    BOOL dark=TRUE;
    DwmSetWindowAttribute(handle,20,&dark,sizeof(dark)); // DWMWA_USE_IMMERSIVE_DARK_MODE
    UINT dpi=GetDpiForWindow(handle);
    SetWindowPos(handle,nullptr,0,0,MulDiv(width,dpi,96),MulDiv(height,dpi,96),SWP_NOMOVE|SWP_NOZORDER);
    ShowWindow(handle,show);
    return handle;
}

static void openCall(ICoreWebView2NewWindowRequestedEventArgs *args);

static bool attach(Window *window,ICoreWebView2Controller *controller) {
    if (!controller || !window->handle) return false;
    controller->AddRef();
    window->controller=controller;
    controller->get_CoreWebView2(&window->web);
    ICoreWebView2Controller2 *paint=nullptr;
    if (SUCCEEDED(controller->QueryInterface(IID_ICoreWebView2Controller2,(void **)&paint))) {
        paint->put_DefaultBackgroundColor({255,13,18,27});
        paint->Release();
    }
    SendMessageW(window->handle,WM_SIZE,IsIconic(window->handle)?SIZE_MINIMIZED:SIZE_RESTORED,0);
    auto web=window->web;
    EventRegistrationToken token;
    web->AddWebResourceRequestedFilter(L"*",COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL);
    web->add_WebResourceRequested(on<ICoreWebView2WebResourceRequestedEventHandler>(
        [](ICoreWebView2 *,ICoreWebView2WebResourceRequestedEventArgs *args) { serve(args); }),&token);
    web->add_NavigationStarting(on<ICoreWebView2NavigationStartingEventHandler>(
        [window](ICoreWebView2 *,ICoreWebView2NavigationStartingEventArgs *args) {
            LPWSTR url=nullptr;
            args->get_Uri(&url);
            if (!ours(url)) args->put_Cancel(TRUE);
            else if (window==&studio) reset();
            CoTaskMemFree(url);
        }),&token);
    web->add_NewWindowRequested(on<ICoreWebView2NewWindowRequestedEventHandler>(
        [window](ICoreWebView2 *,ICoreWebView2NewWindowRequestedEventArgs *args) {
            LPWSTR url=nullptr;
            args->get_Uri(&url);
            args->put_Handled(TRUE);
            if (window==&studio && url==Origin+wstring(L"output.html")) openCall(args);
            CoTaskMemFree(url);
        }),&token);
    web->add_PermissionRequested(on<ICoreWebView2PermissionRequestedEventHandler>(
        [window](ICoreWebView2 *,ICoreWebView2PermissionRequestedEventArgs *args) {
            LPWSTR url=nullptr;
            COREWEBVIEW2_PERMISSION_KIND kind;
            args->get_Uri(&url);
            args->get_PermissionKind(&kind);
            bool webcam=window==&studio && ours(url) && kind==COREWEBVIEW2_PERMISSION_KIND_CAMERA;
            args->put_State(webcam?COREWEBVIEW2_PERMISSION_STATE_ALLOW:COREWEBVIEW2_PERMISSION_STATE_DENY);
            CoTaskMemFree(url);
        }),&token);
    web->add_DocumentTitleChanged(on<ICoreWebView2DocumentTitleChangedEventHandler>([window](ICoreWebView2 *web,IUnknown *) {
        LPWSTR title=nullptr;
        web->get_DocumentTitle(&title);
        SetWindowTextW(window->handle,title);
        CoTaskMemFree(title);
    }),&token);
    web->add_WindowCloseRequested(on<ICoreWebView2WindowCloseRequestedEventHandler>(
        [window](ICoreWebView2 *,IUnknown *) { PostMessageW(window->handle,WM_CLOSE,0,0); }),&token);
    return true;
}

static void openCall(ICoreWebView2NewWindowRequestedEventArgs *args) {
    ICoreWebView2WindowFeatures *features=nullptr;
    ICoreWebView2Deferral *deferral=nullptr;
    UINT32 width=1280,height=720;
    args->get_WindowFeatures(&features);
    features->get_Width(&width);
    features->get_Height(&height);
    features->Release();
    if (call.handle) return;
    RECT frame={0,0,(LONG)width,(LONG)height};
    AdjustWindowRect(&frame,WS_OVERLAPPEDWINDOW,FALSE);
    if (!openWindow(L"RoomCastLive",L"RoomCast Live",&call,frame.right-frame.left,frame.bottom-frame.top)) return;
    args->AddRef();
    args->GetDeferral(&deferral);
    environment->CreateCoreWebView2Controller(call.handle,on<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
        [args,deferral](HRESULT,ICoreWebView2Controller *controller) {
            if (attach(&call,controller)) args->put_NewWindow(call.web);
            deferral->Complete();
            deferral->Release();
            args->Release();
        }));
}

static void openStudio(HRESULT hr,ICoreWebView2Controller *controller) {
    if (!attach(&studio,controller)) {
        if (studio.handle) complain((L"RoomCast could not open its window. Restart the computer and try again. (Error "+std::to_wstring(hr)+L")").c_str());
        return PostQuitMessage(1);
    }
    EventRegistrationToken token;
    studio.web->add_WebMessageReceived(on<ICoreWebView2WebMessageReceivedEventHandler>(
        [](ICoreWebView2 *,ICoreWebView2WebMessageReceivedEventArgs *args) {
            LPWSTR json=nullptr;
            if (SUCCEEDED(args->get_WebMessageAsJson(&json))) receive(json);
            CoTaskMemFree(json);
        }),&token);
    studio.web->add_ProcessFailed(on<ICoreWebView2ProcessFailedEventHandler>(
        [](ICoreWebView2 *web,ICoreWebView2ProcessFailedEventArgs *args) {
            COREWEBVIEW2_PROCESS_FAILED_KIND kind;
            args->get_ProcessFailedKind(&kind);
            if (kind==COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED) web->Reload();
            if (kind==COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED) {
                complain(L"RoomCast stopped. Open it again.");
                PostQuitMessage(1);
            }
        }),&token);
    studio.web->Navigate(Origin);
}

// ---- Start ----

static LRESULT CALLBACK windowEvents(HWND handle,UINT message,WPARAM w,LPARAM l) {
    Window *window=(Window *)GetWindowLongPtrW(handle,GWLP_USERDATA);
    switch (window?message:WM_NULL) {
    case WM_SIZE:
        if (window->controller) {
            RECT area;
            GetClientRect(handle,&area);
            if (w!=SIZE_MINIMIZED) window->controller->put_Bounds(area);
            window->controller->put_IsVisible(w!=SIZE_MINIMIZED);
        }
        break;
    case WM_MOVE:
        if (window->controller) window->controller->NotifyParentWindowPositionChanged();
        break;
    case WM_SETFOCUS:
        if (window->controller) window->controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
        break;
    case WM_DPICHANGED: {
        RECT *to=(RECT *)l;
        SetWindowPos(handle,nullptr,to->left,to->top,to->right-to->left,to->bottom-to->top,SWP_NOZORDER|SWP_NOACTIVATE);
        break;
    }
    case WM_INPUT: deskInput((HRAWINPUT)l); break;
    case WM_TIMER: deskTick(); break;
    case ArrivedMessage: if (frames) postWatch(true); break;
    case TrackMessage: {
        wstring *json=(wstring *)l;
        post(*json);
        delete json;
        break;
    }
    case WM_DESTROY:
        if (window==&studio) { reset(); PostQuitMessage(0); }
        if (window->controller) { window->controller->Close(); window->controller->Release(); }
        if (window->web) window->web->Release();
        *window={};
        break;
    }
    return DefWindowProcW(handle,message,w,l);
}

struct Options : ICoreWebView2EnvironmentOptions {
    static HRESULT copy(const wchar_t *text,LPWSTR *out) { return SHStrDupW(text,out); }
    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID id,void **out) override {
        *out=id==IID_IUnknown || id==IID_ICoreWebView2EnvironmentOptions?this:nullptr;
        return *out?S_OK:E_NOINTERFACE;
    }
    ULONG STDMETHODCALLTYPE AddRef() override { return 1; }
    ULONG STDMETHODCALLTYPE Release() override { return 1; }
    HRESULT STDMETHODCALLTYPE get_AdditionalBrowserArguments(LPWSTR *out) override { return copy(Flags,out); }
    HRESULT STDMETHODCALLTYPE put_AdditionalBrowserArguments(LPCWSTR) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE get_Language(LPWSTR *out) override { return copy(L"",out); }
    HRESULT STDMETHODCALLTYPE put_Language(LPCWSTR) override { return E_NOTIMPL; }
    // The first version with every call used here.
    HRESULT STDMETHODCALLTYPE get_TargetCompatibleBrowserVersion(LPWSTR *out) override { return copy(L"110.0.1587.40",out); }
    HRESULT STDMETHODCALLTYPE put_TargetCompatibleBrowserVersion(LPCWSTR) override { return E_NOTIMPL; }
    HRESULT STDMETHODCALLTYPE get_AllowSingleSignOnUsingOSPrimaryAccount(BOOL *out) override { *out=FALSE; return S_OK; }
    HRESULT STDMETHODCALLTYPE put_AllowSingleSignOnUsingOSPrimaryAccount(BOOL) override { return E_NOTIMPL; }
};

int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,PWSTR,int asked) {
    show=asked;
    CreateMutexW(nullptr,FALSE,L"RoomCast is open");
    if (GetLastError()==ERROR_ALREADY_EXISTS) {
        if (HWND open=FindWindowW(L"RoomCast",nullptr)) focus(open);
        return 0;
    }
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    if (FAILED(CoInitializeEx(nullptr,COINIT_APARTMENTTHREADED))) return 1;
    WNDCLASSW type{};
    type.lpfnWndProc=windowEvents;
    type.hInstance=instance;
    type.hIcon=LoadIconW(instance,MAKEINTRESOURCEW(1));
    type.hCursor=LoadCursorW(nullptr,IDC_ARROW);
    type.hbrBackground=CreateSolidBrush(RGB(13,18,27));
    for (auto name:{L"RoomCast",L"RoomCastLive"}) { type.lpszClassName=name; RegisterClassW(&type); }
    if (!openWindow(L"RoomCast",L"RoomCast",&studio,1220,850)) return 1;
    wchar_t local[MAX_PATH*4];
    GetEnvironmentVariableW(L"LOCALAPPDATA",local,std::size(local));
    static Options options;
    HRESULT hr=CreateCoreWebView2EnvironmentWithOptions(nullptr,(wstring(local)+L"\\RoomCast").c_str(),&options,
        on<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>([](HRESULT hr,ICoreWebView2Environment *made) {
            if (!made || FAILED(made->QueryInterface(IID_ICoreWebView2Environment12,(void **)&environment))) return openStudio(hr,nullptr);
            environment->CreateCoreWebView2Controller(studio.handle,on<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(openStudio));
        }));
    if (FAILED(hr)) {
        complain(hr==HRESULT_FROM_WIN32(ERROR_FILE_NOT_FOUND)?
            L"RoomCast needs Microsoft Edge WebView2. Run the RoomCast installer again to add it.":
            L"RoomCast could not start. Run the RoomCast installer again.");
        return 1;
    }
    MSG message;
    while (GetMessageW(&message,nullptr,0,0)>0) { TranslateMessage(&message); DispatchMessageW(&message); }
    return (int)message.wParam;
}
