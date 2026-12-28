#include "tracker.h"
#include <windows.h>
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <type_traits>
#include <vector>

// ---- MediaPipe 0.10.32 C API, as laid out in its Python bindings ----

struct BaseOptions { const char *data; unsigned size; const char *path; int delegate; };
struct FaceOptions { BaseOptions base; int mode,count; float detection,presence,tracking; bool blendshapes,matrixes; void *callback; };
struct HandOptions { BaseOptions base; int mode,count; float detection,presence,tracking; void *callback; };
struct Point { float x,y,z; bool hasVisibility; float visibility; bool hasPresence; float presence; const char *name; };
struct Points { const Point *at; uint32_t count; };
struct Category { int index; float score; const char *name,*display; };
struct Categories { const Category *at; uint32_t count; };
struct Matrix { uint32_t rows,cols; const float *at; };
struct FaceResult { const Points *faces; uint32_t count; const Categories *shapes; uint32_t shapeCount; const Matrix *matrixes; uint32_t matrixCount; };
struct HandResult { const Categories *sides; uint32_t sideCount; const Points *hands; uint32_t count; const Points *worlds; uint32_t worldCount; };

static HMODULE library;
static int (*imageCreate)(int,int,int,const uint8_t *,int,void **,char **);
static void (*imageFree)(void *);
static int (*faceCreate)(const FaceOptions *,void **,char **);
static int (*faceDetect)(void *,void *,const void *,int64_t,FaceResult *,char **);
static void (*faceFree)(FaceResult *);
static int (*faceClose)(void *,char **);
static int (*handCreate)(const HandOptions *,void **,char **);
static int (*handDetect)(void *,void *,const void *,int64_t,HandResult *,char **);
static void (*handFree)(HandResult *);
static int (*handClose)(void *,char **);

static const int Srgba=2,Video=2;
static void *face,*hand;
static std::wstring models;
static double lastCheck,activeUntil,inferenceMs;

static bool load(const std::wstring &path) {
    if (library) return true;
    HMODULE dll=LoadLibraryW(path.c_str());
    if (!dll) return false;
    bool found=true;
    auto get=[&](auto &f,const char *name) {
        f=reinterpret_cast<std::remove_reference_t<decltype(f)>>(GetProcAddress(dll,name));
        found&=f!=nullptr;
    };
    get(imageCreate,"MpImageCreateFromUint8Data");
    get(imageFree,"MpImageFree");
    get(faceCreate,"MpFaceLandmarkerCreate");
    get(faceDetect,"MpFaceLandmarkerDetectForVideo");
    get(faceFree,"MpFaceLandmarkerCloseResult");
    get(faceClose,"MpFaceLandmarkerClose");
    get(handCreate,"MpHandLandmarkerCreate");
    get(handDetect,"MpHandLandmarkerDetectForVideo");
    get(handFree,"MpHandLandmarkerCloseResult");
    get(handClose,"MpHandLandmarkerClose");
    if (found) library=dll;
    else FreeLibrary(dll);
    return found;
}

// Read here because the library cannot open every Windows path.
static std::vector<char> read(const std::wstring &path) {
    std::vector<char> data;
    FILE *file=_wfopen(path.c_str(),L"rb");
    if (!file) return data;
    fseek(file,0,SEEK_END);
    data.resize(ftell(file));
    fseek(file,0,SEEK_SET);
    if (fread(data.data(),1,data.size(),file)!=data.size()) data.clear();
    fclose(file);
    return data;
}

bool trackerOpen(const std::wstring &folder,bool,std::string &error) {
    trackerClose();
    models=folder+L"\\";
    lastCheck=-INFINITY;
    activeUntil=0;
    inferenceMs=16;
    std::vector<char> model=read(models+L"face_landmarker.task");
    FaceOptions options{{model.data(),unsigned(model.size()),nullptr,0},Video,1,.5f,.5f,.5f,true,true,nullptr};
    if (model.empty() || !load(models+L"libmediapipe.dll") || faceCreate(&options,&face,nullptr)) {
        face=nullptr;
        error="Local face tracking could not start. Reinstall RoomCast.";
        return false;
    }
    return true;
}

void trackerClose() {
    if (face) faceClose(face,nullptr);
    if (hand) handClose(hand,nullptr);
    face=hand=nullptr;
}

static bool openHands() {
    std::vector<char> model=read(models+L"hand_landmarker.task");
    HandOptions options{{model.data(),unsigned(model.size()),nullptr,0},Video,2,.5f,.5f,.5f,nullptr};
    if (!model.empty() && !handCreate(&options,&hand,nullptr)) return true;
    hand=nullptr;
    return false;
}

static void number(std::string &out,float v) {
    char text[24];
    // JSON has no NaN. The page treats null as an invalid point.
    if (std::isfinite(v)) snprintf(text,sizeof text,"%.9g",v);
    else strcpy(text,"null");
    out+=text;
}

static void point(std::string &out,const Point &p) {
    out+="{\"x\":";number(out,p.x);
    out+=",\"y\":";number(out,p.y);
    out+=",\"z\":";number(out,p.z);
    out+='}';
}

template<class T,class F> static void list(std::string &out,const T *at,uint32_t count,F each) {
    out+='[';
    for (uint32_t i=0;i<count;i++) {
        if (i) out+=',';
        each(at[i]);
    }
    out+=']';
}

static void points(std::string &out,const Points *at,uint32_t count) {
    list(out,at,count,[&](const Points &p){ list(out,p.at,p.count,[&](const Point &q){ point(out,q); }); });
}

static void categories(std::string &out,const Categories &c) {
    list(out,c.at,c.count,[&](const Category &k) {
        out+="{\"categoryName\":\"";out+=k.name?k.name:"";
        out+="\",\"score\":";number(out,k.score);
        out+='}';
    });
}

static std::string failed(const char *message) {
    return std::string("{\"type\":\"track-error\",\"message\":\"")+message+"\"}";
}

std::string trackerRun(const uint8_t *rgba,int width,int height,int64_t ms,bool hands) {
    static const char *Stopped="Local landmark tracking stopped. Restart the camera to retry.";
    using Clock=std::chrono::steady_clock;
    auto start=Clock::now();
    if (!face) return failed(Stopped);
    if (hands && !hand && !openHands()) return failed("Hand tracking could not start. Turn hands off and retry.");
    void *image=nullptr;
    if (imageCreate(Srgba,width,height,rgba,width*height*4,&image,nullptr)) return failed(Stopped);
    std::string out="{\"type\":\"track-result\",\"now\":"+std::to_string(ms)+",\"width\":"+std::to_string(width)+",\"height\":"+std::to_string(height)+",\"gpu\":false";
    FaceResult f{};
    bool ok=!faceDetect(face,image,nullptr,ms,&f,nullptr);
    if (ok) {
        // The page only reads the four landmarks that anchor the hands.
        out+=",\"face\":{\"faceLandmarks\":[";
        if (f.count) {
            const char *comma="{";
            for (uint32_t i:{10,152,234,454}) {
                out+=comma;out+='"'+std::to_string(i)+"\":";
                point(out,f.faces[0].at[i]);
                comma=",";
            }
            out+='}';
        }
        out+="],\"facialTransformationMatrixes\":";
        list(out,f.matrixes,f.matrixCount,[&](const Matrix &m) {
            out+="{\"data\":";
            list(out,m.at,m.rows*m.cols,[&](float v){ number(out,v); });
            out+='}';
        });
        out+=",\"faceBlendshapes\":";
        list(out,f.shapes,f.shapeCount,[&](const Categories &c) {
            out+="{\"categories\":";
            categories(out,c);
            out+='}';
        });
        out+='}';
        // Same policy as tracker/worker.js. No "hands" means this pass was skipped.
        if (!f.count || !hands) {
            out+=",\"hands\":null";
            lastCheck=-INFINITY;
        } else {
            double gap=ms>activeUntil?76:inferenceMs<=42?0:std::min(75.,inferenceMs*1.3);
            if (ms-lastCheck>=gap) {
                lastCheck=ms;
                HandResult h{};
                ok=!handDetect(hand,image,nullptr,ms,&h,nullptr);
                if (ok) {
                    out+=",\"hands\":{\"landmarks\":";points(out,h.hands,h.count);
                    out+=",\"worldLandmarks\":";points(out,h.worlds,h.worldCount);
                    out+=",\"handedness\":";list(out,h.sides,h.sideCount,[&](const Categories &c){ categories(out,c); });
                    out+='}';
                    if (h.count) activeUntil=ms+300;
                    handFree(&h);
                }
                double took=std::chrono::duration<double,std::milli>(Clock::now()-start).count();
                inferenceMs+=(std::min(80.,took)-inferenceMs)*.18;
            }
        }
        faceFree(&f);
    }
    imageFree(image);
    return ok?out+'}':failed(Stopped);
}
