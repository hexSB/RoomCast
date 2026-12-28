// RoomCastCamera.dll: a DirectShow camera that shows what RoomCast.exe puts in shared memory.
#include <streams.h>
#include <olectl.h>
#include <initguid.h>
#include <tmmintrin.h>
#include <memory>
#include "camera.h"

DEFINE_GUID(CameraClass,0x81f69ff9,0x3fc3,0x45da,0x9d,0x0e,0xc7,0x10,0xed,0x9e,0x35,0x62);
DEFINE_GUID(SubtypeI420,0x30323449,0x0000,0x0010,0x80,0x00,0x00,0xaa,0x00,0x38,0x9b,0x71);
static const wchar_t Name[]=L"RoomCast Camera";
static const int W=Frames::Width,H=Frames::Height;
static const REFERENCE_TIME Period=333333;

// RGB24 stays the default for apps that take whatever comes first. Its colours leave no doubt.
// Browsers and WebRTC apps ask for I420, which needs no conversion.
enum Format { RGB24,I420,Formats };

static void describe(CMediaType *type,int format) {
    bool rgb=format==RGB24;
    auto *info=(VIDEOINFOHEADER *)type->AllocFormatBuffer(sizeof(VIDEOINFOHEADER));
    if (!info) return;
    ZeroMemory(info,sizeof(*info));
    info->AvgTimePerFrame=Period;
    auto &b=info->bmiHeader;
    b.biSize=sizeof(b);
    b.biWidth=W;
    b.biHeight=H;
    b.biPlanes=1;
    b.biBitCount=rgb?24:12;
    b.biCompression=rgb?(DWORD)BI_RGB:MAKEFOURCC('I','4','2','0');
    b.biSizeImage=W*H*b.biBitCount/8;
    info->dwBitRate=b.biSizeImage*8*30;
    type->SetType(&MEDIATYPE_Video);
    type->SetSubtype(rgb?&MEDIASUBTYPE_RGB24:&SubtypeI420);
    type->SetFormatType(&FORMAT_VideoInfo);
    type->SetTemporalCompression(FALSE);
    type->SetSampleSize(b.biSizeImage);
}

static int recognize(const AM_MEDIA_TYPE *type) {
    if (!type || type->majortype!=MEDIATYPE_Video || type->formattype!=FORMAT_VideoInfo ||
        type->cbFormat<sizeof(VIDEOINFOHEADER) || !type->pbFormat) return -1;
    auto &b=((VIDEOINFOHEADER *)type->pbFormat)->bmiHeader;
    if (b.biWidth!=W || b.biHeight!=H) return -1;
    if (type->subtype==MEDIASUBTYPE_RGB24 && b.biBitCount==24 && b.biCompression==BI_RGB) return RGB24;
    if (type->subtype==SubtypeI420 && b.biCompression==MAKEFOURCC('I','4','2','0')) return I420;
    return -1;
}

// To a bottom-up BGR picture, 16 pixels at a time. Every CPU that runs Windows 11 has SSSE3.
__attribute__((target("ssse3"))) static void toRGB24(const uint8_t *in,uint8_t *out) {
    const __m128i zero=_mm_setzero_si128(),round=_mm_set1_epi16(16);
    const __m128i black=_mm_set1_epi16(16<<7),grey=_mm_set1_epi16(-32768);
    // BT.709 factors, scaled so the high half of each product has five fraction bits.
    const __m128i ky=_mm_set1_epi16(19077),krv=_mm_set1_epi16(14686),kbu=_mm_set1_epi16(17305);
    const __m128i kgu=_mm_set1_epi16(1747),kgv=_mm_set1_epi16(4366);
    const __m128i pack=_mm_setr_epi8(0,1,2,4,5,6,8,9,10,12,13,14,-1,-1,-1,-1);
    for (int y=0;y<H;y++) {
        const uint8_t *l=in+W*y,*u=in+W*H+W/2*(y/2),*v=u+W/2*(H/2);
        uint8_t *o=out+W*3*(H-1-y);
        for (int x=0;x<W;x+=16,l+=16,u+=8,v+=8,o+=48) {
            __m128i Y=_mm_loadu_si128((const __m128i *)l);
            __m128i U=_mm_xor_si128(_mm_unpacklo_epi8(zero,_mm_loadl_epi64((const __m128i *)u)),grey);
            __m128i V=_mm_xor_si128(_mm_unpacklo_epi8(zero,_mm_loadl_epi64((const __m128i *)v)),grey);
            __m128i bu=_mm_mulhi_epi16(U,kbu),rv=_mm_mulhi_epi16(V,krv);
            __m128i g=_mm_add_epi16(_mm_mulhi_epi16(U,kgu),_mm_mulhi_epi16(V,kgv));
            auto light=[&](__m128i wide) {
                return _mm_add_epi16(_mm_mulhi_epi16(_mm_sub_epi16(_mm_slli_epi16(wide,7),black),ky),round);
            };
            __m128i y0=light(_mm_unpacklo_epi8(Y,zero)),y1=light(_mm_unpackhi_epi8(Y,zero));
            auto channel=[&](__m128i low,__m128i high) {
                return _mm_packus_epi16(_mm_srai_epi16(low,5),_mm_srai_epi16(high,5));
            };
            __m128i B=channel(_mm_add_epi16(y0,_mm_unpacklo_epi16(bu,bu)),_mm_add_epi16(y1,_mm_unpackhi_epi16(bu,bu)));
            __m128i G=channel(_mm_sub_epi16(y0,_mm_unpacklo_epi16(g,g)),_mm_sub_epi16(y1,_mm_unpackhi_epi16(g,g)));
            __m128i R=channel(_mm_add_epi16(y0,_mm_unpacklo_epi16(rv,rv)),_mm_add_epi16(y1,_mm_unpackhi_epi16(rv,rv)));
            __m128i bg0=_mm_unpacklo_epi8(B,G),bg1=_mm_unpackhi_epi8(B,G),r0=_mm_unpacklo_epi8(R,zero),r1=_mm_unpackhi_epi8(R,zero);
            __m128i a=_mm_shuffle_epi8(_mm_unpacklo_epi16(bg0,r0),pack),b=_mm_shuffle_epi8(_mm_unpackhi_epi16(bg0,r0),pack);
            __m128i c=_mm_shuffle_epi8(_mm_unpacklo_epi16(bg1,r1),pack),d=_mm_shuffle_epi8(_mm_unpackhi_epi16(bg1,r1),pack);
            _mm_storeu_si128((__m128i *)o,_mm_or_si128(a,_mm_slli_si128(b,12)));
            _mm_storeu_si128((__m128i *)(o+16),_mm_or_si128(_mm_srli_si128(b,4),_mm_slli_si128(c,8)));
            _mm_storeu_si128((__m128i *)(o+32),_mm_or_si128(_mm_srli_si128(c,8),_mm_slli_si128(d,4)));
        }
    }
}

class Stream : public CSourceStream, public IKsPropertySet, public IAMStreamConfig {
    HANDLE map=nullptr,next[2]={},live=nullptr,watching=nullptr;
    const Frames *frames=nullptr;
    LONG64 seen=0;
    int format=RGB24;
    bool chosen=false;
    std::unique_ptr<uint8_t[]> last;

    void disconnect() {
        if (frames) UnmapViewOfFile(frames);
        for (HANDLE *h:{&map,&next[0],&next[1],&live}) { if (*h) CloseHandle(*h); *h=nullptr; }
        frames=nullptr;
    }

    bool connect() {
        if (frames) return true;
        map=OpenFileMappingW(FILE_MAP_READ,FALSE,SHARED("Frames"));
        if (!map) return false;
        next[0]=OpenEventW(SYNCHRONIZE,FALSE,SHARED("Next0"));
        next[1]=OpenEventW(SYNCHRONIZE,FALSE,SHARED("Next1"));
        live=OpenMutexW(SYNCHRONIZE|MUTEX_MODIFY_STATE,FALSE,SHARED("Live"));
        HANDLE arrived=OpenEventW(EVENT_MODIFY_STATE,FALSE,SHARED("Arrived"));
        bool ready=next[0] && next[1] && live && arrived;
        // Another app can keep these objects alive after RoomCast stops.
        if (ready && WaitForSingleObject(live,0)!=WAIT_TIMEOUT) { ReleaseMutex(live); ready=false; }
        if (ready) frames=(const Frames *)MapViewOfFile(map,FILE_MAP_READ,0,0,sizeof(Frames));
        if (frames) { seen=frames->count; SetEvent(arrived); }
        if (arrived) CloseHandle(arrived);
        if (!frames) disconnect();
        return frames;
    }

    void put(const uint8_t *picture,BYTE *out) {
        if (format==RGB24) toRGB24(picture,out);
        else memcpy(out,picture,Frames::Size);
    }

    // RoomCast leaves the newest slot alone until two more pictures arrive. Try again if they did.
    template<class F> void newest(F use) {
        do {
            seen=frames->count;
            use(frames->picture[seen%Frames::Slots]);
            MemoryBarrier();
        } while (frames->count>seen+1);
    }

 public:
    Stream(HRESULT *hr,CSource *parent) : CSourceStream(NAME("RoomCast Camera"),hr,parent,L"Capture") {}
    ~Stream() { disconnect(); }
    DECLARE_IUNKNOWN

    STDMETHODIMP NonDelegatingQueryInterface(REFIID id,void **out) override {
        if (id==IID_IKsPropertySet) return GetInterface((IKsPropertySet *)this,out);
        if (id==IID_IAMStreamConfig) return GetInterface((IAMStreamConfig *)this,out);
        return CSourceStream::NonDelegatingQueryInterface(id,out);
    }
    STDMETHODIMP Notify(IBaseFilter *,Quality) override { return NOERROR; }

    HRESULT OnThreadCreate() override {
        watching=CreateEventW(nullptr,TRUE,FALSE,SHARED("Watching"));
        last.reset(new uint8_t[Frames::Size]);
        memset(last.get(),16,W*H);
        memset(last.get()+W*H,128,W*H/2);
        return NOERROR;
    }
    // Hold on to RoomCast only while streaming.
    HRESULT OnThreadDestroy() override {
        disconnect();
        if (watching) CloseHandle(watching);
        watching=nullptr;
        last.reset();
        return NOERROR;
    }

    HRESULT FillBuffer(IMediaSample *sample) override {
        BYTE *out=nullptr;
        HRESULT hr=sample->GetPointer(&out);
        if (FAILED(hr)) return hr;
        if (connect()) {
            HANDLE either[]={next[(seen+1)&1],live};
            DWORD woke=frames->count>seen?WAIT_OBJECT_0:WaitForMultipleObjects(2,either,FALSE,500);
            if (woke==WAIT_OBJECT_0+1 || woke==WAIT_ABANDONED_0+1) {
                ReleaseMutex(live);
                // Dim the last picture to show that RoomCast stopped.
                if (frames->count) newest([&](const uint8_t *picture) {
                    for (int i=0;i<Frames::Size;i++) last[i]=i<W*H?16+(picture[i]-16)/4:128+(picture[i]-128)/4;
                });
                disconnect();
                put(last.get(),out);
            } else if (!frames->count) put(last.get(),out);
            else newest([&](const uint8_t *picture) { put(picture,out); });
        } else {
            Sleep(100);
            put(last.get(),out);
        }
        sample->SetActualDataLength(format==RGB24?W*H*3:Frames::Size);
        sample->SetSyncPoint(TRUE);
        CRefTime now;
        if (SUCCEEDED(m_pFilter->StreamTime(now))) {
            REFERENCE_TIME start=now,end=start+Period;
            sample->SetTime(&start,&end);
        }
        return NOERROR;
    }

    HRESULT GetMediaType(int index,CMediaType *type) override {
        if (index<0) return E_INVALIDARG;
        if (index>=(chosen?1:Formats)) return VFW_S_NO_MORE_ITEMS;
        describe(type,chosen?format:index);
        return type->Format()?NOERROR:E_OUTOFMEMORY;
    }
    HRESULT CheckMediaType(const CMediaType *type) override {
        int wanted=recognize(type);
        return wanted<0 || (chosen && wanted!=format)?VFW_E_TYPE_NOT_ACCEPTED:NOERROR;
    }
    HRESULT SetMediaType(const CMediaType *type) override {
        HRESULT hr=CSourceStream::SetMediaType(type);
        if (SUCCEEDED(hr)) format=recognize(type);
        return hr;
    }
    HRESULT DecideBufferSize(IMemAllocator *allocator,ALLOCATOR_PROPERTIES *wanted) override {
        wanted->cBuffers=1;
        wanted->cbBuffer=m_mt.GetSampleSize();
        ALLOCATOR_PROPERTIES actual;
        HRESULT hr=allocator->SetProperties(wanted,&actual);
        return FAILED(hr)?hr:actual.cbBuffer<wanted->cbBuffer?E_FAIL:NOERROR;
    }

    STDMETHODIMP SetFormat(AM_MEDIA_TYPE *type) override {
        if (!type) return E_POINTER;
        int wanted=recognize(type);
        if (wanted<0) return VFW_E_INVALIDMEDIATYPE;
        CAutoLock lock(m_pFilter->pStateLock());
        if (IsConnected()) return wanted==format?S_OK:VFW_E_ALREADY_CONNECTED;
        format=wanted;
        chosen=true;
        return S_OK;
    }
    STDMETHODIMP GetFormat(AM_MEDIA_TYPE **out) override {
        if (!out) return E_POINTER;
        CMediaType type;
        describe(&type,format);
        *out=CreateMediaType(&type);
        return *out?S_OK:E_OUTOFMEMORY;
    }
    STDMETHODIMP GetNumberOfCapabilities(int *count,int *size) override {
        if (!count || !size) return E_POINTER;
        *count=Formats;
        *size=sizeof(VIDEO_STREAM_CONFIG_CAPS);
        return S_OK;
    }
    STDMETHODIMP GetStreamCaps(int index,AM_MEDIA_TYPE **out,BYTE *caps) override {
        if (!out || !caps) return E_POINTER;
        if (index<0) return E_INVALIDARG;
        if (index>=Formats) return S_FALSE;
        CMediaType type;
        describe(&type,index);
        *out=CreateMediaType(&type);
        if (!*out) return E_OUTOFMEMORY;
        VIDEO_STREAM_CONFIG_CAPS c{};
        c.guid=FORMAT_VideoInfo;
        c.InputSize=c.MinCroppingSize=c.MaxCroppingSize=c.MinOutputSize=c.MaxOutputSize=SIZE{W,H};
        c.CropGranularityX=c.CropGranularityY=c.CropAlignX=c.CropAlignY=c.OutputGranularityX=c.OutputGranularityY=1;
        c.MinFrameInterval=c.MaxFrameInterval=Period;
        c.MinBitsPerSecond=c.MaxBitsPerSecond=((VIDEOINFOHEADER *)type.Format())->dwBitRate;
        memcpy(caps,&c,sizeof(c));
        return S_OK;
    }

    // Apps look for the pin marked as capture.
    STDMETHODIMP Set(REFGUID,DWORD,void *,DWORD,void *,DWORD) override { return E_NOTIMPL; }
    STDMETHODIMP Get(REFGUID set,DWORD id,void *,DWORD,void *data,DWORD size,DWORD *returned) override {
        if (set!=AMPROPSETID_Pin) return E_PROP_SET_UNSUPPORTED;
        if (id!=AMPROPERTY_PIN_CATEGORY) return E_PROP_ID_UNSUPPORTED;
        if (!data && !returned) return E_POINTER;
        if (returned) *returned=sizeof(GUID);
        if (data && size<sizeof(GUID)) return E_UNEXPECTED;
        if (data) *(GUID *)data=PIN_CATEGORY_CAPTURE;
        return S_OK;
    }
    STDMETHODIMP QuerySupported(REFGUID set,DWORD id,DWORD *support) override {
        if (set!=AMPROPSETID_Pin) return E_PROP_SET_UNSUPPORTED;
        if (id!=AMPROPERTY_PIN_CATEGORY) return E_PROP_ID_UNSUPPORTED;
        if (support) *support=KSPROPERTY_SUPPORT_GET;
        return S_OK;
    }
};

class Camera : public CSource {
    Camera(IUnknown *outer,HRESULT *hr) : CSource(NAME("RoomCast Camera"),outer,CameraClass) { new Stream(hr,this); }
 public:
    static CUnknown *WINAPI create(IUnknown *outer,HRESULT *hr) { return new Camera(outer,hr); }
    // Some apps ask the filter instead of its pin.
    STDMETHODIMP NonDelegatingQueryInterface(REFIID id,void **out) override {
        return id==IID_IAMStreamConfig?GetPin(0)->QueryInterface(id,out):CSource::NonDelegatingQueryInterface(id,out);
    }
};

CFactoryTemplate g_Templates[]={{Name,&CameraClass,Camera::create,nullptr,nullptr}};
int g_cTemplates=1;

static HRESULT list(bool add) {
    HRESULT hr=AMovieDllRegisterServer2(add);
    if (FAILED(hr) || FAILED(hr=CoInitialize(nullptr))) return hr;
    IFilterMapper2 *mapper=nullptr;
    hr=CoCreateInstance(CLSID_FilterMapper2,nullptr,CLSCTX_INPROC_SERVER,IID_IFilterMapper2,(void **)&mapper);
    if (SUCCEEDED(hr)) {
        hr=mapper->UnregisterFilter(&CLSID_VideoInputDeviceCategory,Name,CameraClass);
        if (add) {
            const REGPINTYPES type={&MEDIATYPE_Video,&MEDIASUBTYPE_NULL};
            const REGFILTERPINS pin={const_cast<wchar_t *>(L"Output"),FALSE,TRUE,FALSE,FALSE,&CLSID_NULL,nullptr,1,&type};
            REGFILTER2 filter{};
            filter.dwVersion=1;
            filter.dwMerit=MERIT_DO_NOT_USE;
            filter.cPins=1;
            filter.rgPins=&pin;
            hr=mapper->RegisterFilter(CameraClass,Name,nullptr,&CLSID_VideoInputDeviceCategory,Name,&filter);
        }
        mapper->Release();
    }
    CoUninitialize();
    return hr;
}
STDAPI DllRegisterServer() { return list(true); }
STDAPI DllUnregisterServer() { return list(false); }

extern "C" BOOL WINAPI DllEntryPoint(HINSTANCE,ULONG,LPVOID);
BOOL APIENTRY DllMain(HANDLE module,DWORD reason,LPVOID reserved) { return DllEntryPoint((HINSTANCE)module,reason,reserved); }
