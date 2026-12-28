// RoomCast.exe starts the bundled server. The server runs it again with
// --camera (same pipe format as Source/camera.m) or --desk-activity.
#include <windows.h>
#include <codecapi.h>
#include <fcntl.h>
#include <io.h>
#include <mfapi.h>
#include <mferror.h>
#include <mftransform.h>
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <iterator>
#include <string>
#include <vector>
#include <wmcodecdsp.h>
using Bytes=std::vector<uint8_t>;

static std::wstring beside(const wchar_t *name) {
    wchar_t path[MAX_PATH*4];
    DWORD size=GetModuleFileNameW(nullptr,path,std::size(path));
    std::wstring full(path,size);
    return full.substr(0,full.find_last_of(L'\\')+1)+name;
}

static int say(const char *status,int code) {
    printf("%s\n",status);
    fflush(stdout);
    return code;
}

// ---- Camera ----

static const int Width=1920,Height=1080;
static const uint32_t MaxPacket=8<<20;
static void *(*createCamera)(int,int,float);
static void (*deleteCamera)(void *);
static void (*sendFrame)(void *,const void *);
static void *camera;
static IMFTransform *decoder;
static Bytes headers,picture(Width*Height*3);
static LONGLONG frameTime;

static const uint8_t StartCode[]={0,0,0,1};

// avcC holds the stream headers. The Windows decoder wants them inline.
static bool configure(const Bytes &d) {
    size_t at=6;
    if (d.size()<7 || (d[4]&3)!=3) return false;
    headers.clear();
    auto take=[&](int count) {
        while (count--) {
            if (at+2>d.size()) return false;
            size_t size=d[at]<<8|d[at+1];
            at+=2;
            if (!size || size>d.size()-at) return false;
            headers.insert(headers.end(),StartCode,StartCode+4);
            headers.insert(headers.end(),d.begin()+at,d.begin()+at+size);
            at+=size;
        }
        return true;
    };
    if (!take(d[5]&31) || at>=d.size()) return false;
    int count=d[at++];
    return take(count);
}

static bool chooseOutput() {
    for (DWORD i=0;;i++) {
        IMFMediaType *type=nullptr;
        if (FAILED(decoder->GetOutputAvailableType(0,i,&type))) return false;
        GUID format{};
        type->GetGUID(MF_MT_SUBTYPE,&format);
        bool ok=format==MFVideoFormat_NV12 && SUCCEEDED(decoder->SetOutputType(0,type,0));
        type->Release();
        if (ok) return true;
    }
}

static bool openDecoder() {
    if (FAILED(CoInitializeEx(nullptr,COINIT_MULTITHREADED)) || FAILED(MFStartup(MF_VERSION,MFSTARTUP_LITE)) ||
        FAILED(CoCreateInstance(CLSID_CMSH264DecoderMFT,nullptr,CLSCTX_INPROC_SERVER,IID_PPV_ARGS(&decoder)))) return false;
    IMFAttributes *attributes=nullptr;
    if (SUCCEEDED(decoder->GetAttributes(&attributes))) {
        attributes->SetUINT32(CODECAPI_AVLowLatencyMode,TRUE);
        attributes->Release();
    }
    IMFMediaType *type=nullptr;
    if (FAILED(MFCreateMediaType(&type))) return false;
    type->SetGUID(MF_MT_MAJOR_TYPE,MFMediaType_Video);
    type->SetGUID(MF_MT_SUBTYPE,MFVideoFormat_H264);
    type->SetUINT32(MF_MT_INTERLACE_MODE,MFVideoInterlace_MixedInterlaceOrProgressive);
    MFSetAttributeSize(type,MF_MT_FRAME_SIZE,Width,Height);
    bool ok=SUCCEEDED(decoder->SetInputType(0,type,0)) && chooseOutput();
    type->Release();
    return ok && SUCCEEDED(decoder->ProcessMessage(MFT_MESSAGE_NOTIFY_BEGIN_STREAMING,0));
}

static uint8_t clip(int v) { return (uint8_t)std::clamp(v>>16,0,255); }

// NV12 from the decoder to the camera's top-down BGR.
static bool deliver(IMFMediaBuffer *buffer) {
    IMFMediaType *type=nullptr;
    if (FAILED(decoder->GetOutputCurrentType(0,&type))) return false;
    UINT32 width=0,height=0;
    MFGetAttributeSize(type,MF_MT_FRAME_SIZE,&width,&height);
    UINT32 stride=MFGetAttributeUINT32(type,MF_MT_DEFAULT_STRIDE,width);
    bool full=MFGetAttributeUINT32(type,MF_MT_VIDEO_NOMINAL_RANGE,MFNominalRange_16_235)==MFNominalRange_0_255;
    bool sd=MFGetAttributeUINT32(type,MF_MT_YUV_MATRIX,MFVideoTransferMatrix_BT709)==MFVideoTransferMatrix_BT601;
    type->Release();
    BYTE *data=nullptr;
    DWORD size=0;
    if (width<(UINT32)Width || height<(UINT32)Height || stride<width || FAILED(buffer->Lock(&data,nullptr,&size))) return false;
    bool ok=size>=(size_t)stride*height*3/2;
    if (ok) {
        double kr=sd?.299:.2126,kb=sd?.114:.0722,kg=1-kr-kb;
        double luma=full?1:255./219,chroma=full?1:255./224;
        int black=full?0:16,one=65536;
        int y1=lround(luma*one),rv=lround(2*(1-kr)*chroma*one),bu=lround(2*(1-kb)*chroma*one);
        int gu=lround(2*(1-kb)*kb/kg*chroma*one),gv=lround(2*(1-kr)*kr/kg*chroma*one);
        const uint8_t *uv=data+(size_t)stride*height;
        for (int y=0;y<Height;y++) {
            const uint8_t *l=data+(size_t)stride*y,*c=uv+(size_t)stride*(y/2);
            uint8_t *out=&picture[(size_t)Width*3*y];
            for (int x=0;x<Width;x++,out+=3) {
                int v=(l[x]-black)*y1+one/2,u=c[x&~1]-128,w=c[x|1]-128;
                out[0]=clip(v+bu*u);
                out[1]=clip(v-gu*u-gv*w);
                out[2]=clip(v+rv*w);
            }
        }
    }
    buffer->Unlock();
    if (ok) sendFrame(camera,picture.data());
    return ok;
}

static bool drain() {
    for (;;) {
        MFT_OUTPUT_STREAM_INFO info{};
        if (FAILED(decoder->GetOutputStreamInfo(0,&info))) return false;
        IMFSample *sample=nullptr;
        IMFMediaBuffer *buffer=nullptr;
        if (FAILED(MFCreateSample(&sample))) return false;
        if (FAILED(MFCreateMemoryBuffer(info.cbSize,&buffer))) { sample->Release(); return false; }
        sample->AddBuffer(buffer);
        MFT_OUTPUT_DATA_BUFFER output{0,sample,0,nullptr};
        DWORD status=0;
        HRESULT hr=decoder->ProcessOutput(0,1,&output,&status);
        if (output.pEvents) output.pEvents->Release();
        bool ok=true;
        if (SUCCEEDED(hr)) ok=deliver(buffer);
        else if (hr==MF_E_TRANSFORM_STREAM_CHANGE) ok=chooseOutput();
        buffer->Release();
        sample->Release();
        if (hr==MF_E_TRANSFORM_NEED_MORE_INPUT) return true;
        if (!ok || (FAILED(hr) && hr!=MF_E_TRANSFORM_STREAM_CHANGE)) return false;
    }
}

static bool decode(Bytes &d) {
    // Swap each four-byte length for a start code of the same size.
    for (size_t at=0;at<d.size();) {
        if (d.size()-at<4) return false;
        size_t size=(size_t)d[at]<<24|d[at+1]<<16|d[at+2]<<8|d[at+3];
        if (size>d.size()-at-4) return false;
        memcpy(&d[at],StartCode,4);
        at+=4+size;
    }
    DWORD total=(DWORD)(headers.size()+d.size());
    IMFSample *sample=nullptr;
    IMFMediaBuffer *buffer=nullptr;
    BYTE *into=nullptr;
    if (FAILED(MFCreateSample(&sample))) return false;
    bool ok=SUCCEEDED(MFCreateMemoryBuffer(total,&buffer)) && SUCCEEDED(buffer->Lock(&into,nullptr,nullptr));
    if (ok) {
        std::copy(headers.begin(),headers.end(),into);
        std::copy(d.begin(),d.end(),into+headers.size());
        buffer->Unlock();
        buffer->SetCurrentLength(total);
        sample->AddBuffer(buffer);
        sample->SetSampleTime(frameTime);
        sample->SetSampleDuration(333333);
        frameTime+=333333;
        headers.clear();
        ok=SUCCEEDED(decoder->ProcessInput(0,sample,0)) && drain();
    }
    if (buffer) buffer->Release();
    sample->Release();
    return ok;
}

static bool readAll(void *into,size_t size) { return fread(into,1,size,stdin)==size; }

static int cameraMain() {
    HKEY key=nullptr;
    // The installer registers the camera under this class. See camera.patch.
    if (RegOpenKeyExW(HKEY_CLASSES_ROOT,L"CLSID\\{81F69FF9-3FC3-45DA-9D0E-C710ED9E3562}",0,KEY_READ,&key)) return say("missing",3);
    RegCloseKey(key);
    HMODULE library=LoadLibraryW(beside(L"RoomCastCamera.dll").c_str());
    if (!library) return say("missing",3);
    createCamera=(decltype(createCamera))GetProcAddress(library,"scCreateCamera");
    deleteCamera=(decltype(deleteCamera))GetProcAddress(library,"scDeleteCamera");
    sendFrame=(decltype(sendFrame))GetProcAddress(library,"scSendFrame");
    if (!createCamera || !deleteCamera || !sendFrame || !openDecoder()) return say("failed",1);
    // After a restart, apps watching the camera need a moment to let go of the last session.
    for (int i=0;i<40 && !(camera=createCamera(Width,Height,0));i++) Sleep(100);
    if (!camera) return say("failed",1);
    say("live",0);
    int code=0;
    uint32_t header;
    // The pipe closes when RoomCast stops video, exits or crashes.
    while (readAll(&header,sizeof(header))) {
        uint32_t size=_byteswap_ulong(header);
        uint8_t type;
        if (size<2 || size>MaxPacket || !readAll(&type,1)) { code=1; break; }
        Bytes data(size-1);
        if (!readAll(data.data(),data.size()) || !(type==0 ? configure(data) : decode(data))) { code=1; break; }
    }
    deleteCamera(camera);
    return code;
}

// ---- Keyboard and mouse activity ----

static double wheelAt=-1,keyAt=-1,leftAt=-1,rightAt=-1;
static double seconds() { return GetTickCount64()/1000.; }

// Only the time of an event is kept. Key codes are never read.
static LRESULT CALLBACK activityWindow(HWND window,UINT message,WPARAM w,LPARAM l) {
    if (message==WM_INPUT) {
        RAWINPUT input;
        UINT size=sizeof(input);
        if (GetRawInputData((HRAWINPUT)l,RID_INPUT,&input,&size,sizeof(RAWINPUTHEADER))!=(UINT)-1) {
            if (input.header.dwType==RIM_TYPEKEYBOARD) {
                if (!(input.data.keyboard.Flags&RI_KEY_BREAK)) keyAt=seconds();
            } else if (input.header.dwType==RIM_TYPEMOUSE) {
                USHORT flags=input.data.mouse.usButtonFlags;
                if (flags&(RI_MOUSE_WHEEL|RI_MOUSE_HWHEEL)) wheelAt=seconds();
                if (flags&RI_MOUSE_LEFT_BUTTON_DOWN) leftAt=seconds();
                if (flags&RI_MOUSE_RIGHT_BUTTON_DOWN) rightAt=seconds();
            }
        }
    }
    return DefWindowProcW(window,message,w,l);
}

static int activityMain() {
    WNDCLASSW type{};
    type.lpfnWndProc=activityWindow;
    type.hInstance=GetModuleHandleW(nullptr);
    type.lpszClassName=L"RoomCastActivity";
    RegisterClassW(&type);
    HWND window=CreateWindowW(type.lpszClassName,L"",0,0,0,0,0,HWND_MESSAGE,nullptr,type.hInstance,nullptr);
    RAWINPUTDEVICE devices[]={{1,2,RIDEV_INPUTSINK,window},{1,6,RIDEV_INPUTSINK,window}};
    if (!window || !RegisterRawInputDevices(devices,2,sizeof(*devices))) return 1;
    char line[192],previous[192]={};
    for (unsigned n=0;;n++) {
        MSG message;
        while (PeekMessageW(&message,nullptr,0,0,PM_REMOVE)) DispatchMessageW(&message);
        POINT p{};
        GetCursorPos(&p);
        double now=seconds();
        auto across=[](int at,int from,int size) { return std::clamp((at-from)/(double)std::max(1,size),0.,1.); };
        auto pulse=[now](double at) { return at<0 ? 0. : std::clamp(1-(now-at)/.175,0.,1.); };
        // Hold short taps long enough to animate, like activity.c.
        bool left=GetAsyncKeyState(VK_LBUTTON)<0 || now-leftAt<.07;
        bool right=GetAsyncKeyState(VK_RBUTTON)<0 || now-rightAt<.07;
        snprintf(line,sizeof(line),"{\"x\":%.4f,\"y\":%.4f,\"left\":%s,\"right\":%s,\"scroll\":%.2f,\"typing\":%.2f}",
            across(p.x,GetSystemMetrics(SM_XVIRTUALSCREEN),GetSystemMetrics(SM_CXVIRTUALSCREEN)),
            across(p.y,GetSystemMetrics(SM_YVIRTUALSCREEN),GetSystemMetrics(SM_CYVIRTUALSCREEN)),
            left?"true":"false",right?"true":"false",pulse(wheelAt),pulse(keyAt));
        if (n%30==0 || strcmp(line,previous)) {
            if (puts(line)<0 || fflush(stdout)) return 1;
            strcpy(previous,line);
        }
        Sleep(16);
    }
}

// ---- Start ----

int WINAPI wWinMain(HINSTANCE,HINSTANCE,PWSTR arguments,int) {
    // The server and page expect plain newlines and untouched frames.
    if (*arguments) { _setmode(_fileno(stdin),_O_BINARY); _setmode(_fileno(stdout),_O_BINARY); }
    if (!wcscmp(arguments,L"--camera")) return cameraMain();
    if (!wcscmp(arguments,L"--desk-activity")) return activityMain();
    std::wstring node=beside(L"node.exe"),command=L"\""+node+L"\" \""+beside(L"server.cjs")+L"\"";
    STARTUPINFOW start{};
    start.cb=sizeof(start);
    PROCESS_INFORMATION process{};
    if (!CreateProcessW(node.c_str(),command.data(),nullptr,nullptr,FALSE,CREATE_NO_WINDOW,nullptr,nullptr,&start,&process)) {
        MessageBoxW(nullptr,L"RoomCast could not start. Run the RoomCast installer again.",L"RoomCast",MB_ICONERROR);
        return 1;
    }
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    return 0;
}
