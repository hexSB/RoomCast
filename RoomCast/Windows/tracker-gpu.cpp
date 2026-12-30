// The steps around the models, ported from MediaPipe 0.10.32 (Apache-2.0) so both trackers agree.
// How hands are followed from one picture to the next is changed, which loses fewer. Check it with tracker-tests/hands-bench.mjs.
// Float and double follow the original. Its calculators are named where they are not obvious.
#define _USE_MATH_DEFINES
#include "tracker-gpu.h"
#include "tracker-net.h"
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <limits>
#include <map>

using std::min;
using std::max;
using std::vector;
struct Rect { float x,y,w,h,angle; };                  // Centre and size as parts of the picture.
struct Found { float score,x,y,w,h; float key[7][2]; }; // Corner and size.
struct Track { Rect crop; float x,y; };                  // Where to look next and the last palm centre.
struct Low { float raw,smooth; bool used; };
struct Filter { Low value,speed; };

static const float Pi=3.14159265358979323846f;
static const int Landmarks=478;
static const uint16_t Subset[146]={0,1,4,5,6,7,8,10,13,14,17,21,33,37,39,40,46,52,53,54,55,58,61,63,65,66,67,70,78,80,81,82,84,87,88,91,93,95,103,105,107,109,127,132,133,
    136,144,145,146,148,149,150,152,153,154,155,157,158,159,160,161,162,163,168,172,173,176,178,181,185,191,195,197,234,246,249,251,263,267,269,270,276,282,283,284,285,
    288,291,293,295,296,297,300,308,310,311,312,314,317,318,321,323,324,332,334,336,338,356,361,362,365,373,374,375,377,378,379,380,381,382,384,385,386,387,388,389,390,
    397,398,400,402,405,409,415,454,466,468,469,470,471,472,473,474,475,476,477};
static const char *const Shapes[52]={"_neutral","browDownLeft","browDownRight","browInnerUp","browOuterUpLeft","browOuterUpRight","cheekPuff","cheekSquintLeft","cheekSquintRight",
    "eyeBlinkLeft","eyeBlinkRight","eyeLookDownLeft","eyeLookDownRight","eyeLookInLeft","eyeLookInRight","eyeLookOutLeft","eyeLookOutRight","eyeLookUpLeft","eyeLookUpRight",
    "eyeSquintLeft","eyeSquintRight","eyeWideLeft","eyeWideRight","jawForward","jawLeft","jawOpen","jawRight","mouthClose","mouthDimpleLeft","mouthDimpleRight","mouthFrownLeft",
    "mouthFrownRight","mouthFunnel","mouthLeft","mouthLowerDownLeft","mouthLowerDownRight","mouthPressLeft","mouthPressRight","mouthPucker","mouthRight","mouthRollLower",
    "mouthRollUpper","mouthShrugLower","mouthShrugUpper","mouthSmileLeft","mouthSmileRight","mouthStretchLeft","mouthStretchRight","mouthUpperUpLeft","mouthUpperUpRight",
    "noseSneerLeft","noseSneerRight"};

static std::wstring models;
static bool handsOpen,hasFace;
static Rect face;
static vector<Track> hands;
static float brightness; // Of the face, 0-255
static Filter filters[Landmarks][3];
static int64_t filtered,faceAt,lostAt;
static bool searched;
static vector<float> canonical; // x,y,z,u,v for each face landmark
static vector<std::pair<int,float>> weights;
static int W,H;

// ---- Files ----

// The .task files are zips that store their members uncompressed. The list of members is at the end.
static std::map<std::string,vector<uint8_t>> unpack(const std::wstring &path) {
    std::map<std::string,vector<uint8_t>> files;
    FILE *file=_wfopen(path.c_str(),L"rb");
    if (!file) return files;
    fseek(file,0,SEEK_END);
    vector<uint8_t> zip(ftell(file));
    fseek(file,0,SEEK_SET);
    size_t size=fread(zip.data(),1,zip.size(),file);
    fclose(file);
    auto u16=[&](size_t at)->size_t { return at+2<=size?zip[at]|zip[at+1]<<8:0; };
    auto u32=[&](size_t at){ return u16(at)|u16(at+2)<<16; };
    if (size<22) return files;
    for (size_t at=u32(size-6),n=u16(size-12);n-- && u32(at)==0x02014b50;at+=46+u16(at+28)+u16(at+30)+u16(at+32)) {
        size_t head=u32(at+42),data=head+30+u16(head+26)+u16(head+28),length=u32(at+24);
        if (u16(at+10) || at+46+u16(at+28)>size || data+length>size) break;
        files[std::string(&zip[at+46],&zip[at+46]+u16(at+28))].assign(&zip[data],&zip[data]+length);
    }
    return files;
}

// Calls each(field,number,float,bytes,length) for every field of a protobuf message.
template<class F> static void fields(const uint8_t *at,size_t size,F each) {
    const uint8_t *end=at+size;
    auto number=[&]{ uint64_t v=0; for (int s=0;at<end;s+=7) { v|=uint64_t(*at&127)<<s; if (*at++<128) break; } return v; };
    while (at<end) {
        uint64_t tag=number(),v=0;
        float real=0;
        if ((tag&7)==0) v=number();
        else if ((tag&7)==5 && end-at>=4) { memcpy(&real,at,4);at+=4; }
        else if ((tag&7)==2 && (v=number())<=uint64_t(end-at)) at+=v;
        else return;
        each(int(tag>>3),v,real,at-((tag&7)==2?v:0));
    }
}

static bool openModels(const wchar_t *task,const std::vector<std::pair<int,const char *>> &nets) {
    auto files=unpack(models+task);
    for (auto &n:nets) if (files[n.second].empty() || !netOpen(n.first,files[n.second].data())) return false;
    auto &mesh=files["geometry_pipeline_metadata_landmarks.binarypb"];
    fields(mesh.data(),mesh.size(),[&](int field,uint64_t size,float,const uint8_t *at) {
        if (field==1) fields(at,size,[&](int f,uint64_t,float v,const uint8_t *){ if (f==3) canonical.push_back(v); });
        if (field!=2) return;
        std::pair<int,float> w{};
        fields(at,size,[&](int f,uint64_t v,float real,const uint8_t *){ if (f==1) w.first=int(v); if (f==2) w.second=real; });
        weights.push_back(w);
    });
    return true;
}

bool gpuOpen(const std::wstring &folder) {
    gpuClose();
    models=folder;
    for (int card=0;netStart(card);card++) {
        if (openModels(L"face_landmarker.task",{{FaceFind,"face_detector.tflite"},{FaceMesh,"face_landmarks_detector.tflite"},{FaceShapes,"face_blendshapes.tflite"}})) return canonical.size()==468*5;
        gpuClose();
    }
    return false;
}

void gpuClose() {
    netClose();
    handsOpen=hasFace=false;
    hands.clear();
    canonical.clear();
    weights.clear();
    filtered=faceAt=lostAt=0;
    brightness=0;
}

// Both hand models miss far more in a dark, noisy picture. Brighten one by its face and average the noise a little.
static const uint8_t *light(const uint8_t *rgba) {
    static vector<uint8_t> lit;
    float sum=0;
    int seen=0;
    if (hasFace) for (int i=0;i<256;i++) {
        int x=int((face.x+(i%16/15.f-.5f)*face.w/2)*W),y=int((face.y+(i/16/15.f-.5f)*face.h/2)*H);
        if (x<0 || y<0 || x>=W || y>=H) continue;
        const uint8_t *p=rgba+(size_t(y)*W+x)*4;
        sum+=.3f*p[0]+.59f*p[1]+.11f*p[2];
        seen++;
    }
    if (seen) brightness+=(sum/seen-brightness)*(brightness?.1f:1);
    if (!brightness || brightness>75) return rgba;
    unsigned gain=unsigned(256*min(2.5f,90/brightness));
    size_t row=size_t(W)*4;
    lit.assign(rgba,rgba+row*H);
    for (size_t i=0;i+row+4<row*H;i++) lit[i]=uint8_t(min(255u,(unsigned(rgba[i])+rgba[i+4]+rgba[i+row]+rgba[i+row+4])*gain>>10));
    return lit.data();
}

// ---- Regions of the picture ----

static float turn(float angle) { return angle-2*M_PI*std::floor((angle+M_PI)/(2*M_PI)); }

// RectTransformationCalculator
static Rect grow(Rect r,float scale,float shift,bool square) {
    float w=r.w,h=r.h;
    if (r.angle==0) r.y+=h*shift;
    else {
        r.x+=-H*h*shift*std::sin(r.angle)/W;
        r.y+=H*h*shift*std::cos(r.angle)/H;
    }
    if (square) {
        float side=max(w*W,h*H);
        w=side/W;h=side/H;
    }
    r.w=w*scale;r.h=h*scale;
    return r;
}

// The mapping from a crop's 0-1 coordinates back to the picture's.
struct Map {
    float xx,xy,x,yx,yy,y,z;
    explicit Map(const Rect &r) {
        float a=r.w*W,b=r.h*H,c=std::cos(r.angle),d=std::sin(r.angle),g=1.f/W,h=1.f/H;
        xx=a*c*g;xy=-b*d*g;x=(-.5f*a*c+.5f*b*d+r.x*W)*g;
        yx=a*d*h;yy=b*c*h;y=(-.5f*b*c-.5f*a*d+r.y*H)*h;
        z=std::sqrt(xx*xx+yx*yx);
    }
    Point operator()(float px,float py,float pz=0) const {
        Point p{};
        p.x=px*xx+py*xy+x;p.y=px*yx+py*yy+y;p.z=z*pz;
        return p;
    }
};

// Follows OpenCV's boxPoints, whose crop starts on a pixel instead of at its corner.
static Crop crop(const Rect &r,int size) {
    float angle=r.angle*180.f/M_PI;
    double turned=angle*M_PI/180;
    float b=float(std::cos(turned))*.5f,a=float(std::sin(turned))*.5f,w=r.w*W,h=r.h*H,cx=r.x*W,cy=r.y*H;
    float bx=cx-a*h-b*w,by=cy+b*h-a*w,tx=cx+a*h-b*w,ty=cy-b*h-a*w;
    return {tx,ty,(2*cx-bx-tx)/size,(2*cy-by-ty)/size,(bx-tx)/size,(by-ty)/size};
}

// The whole picture with bars above and below, or beside it.
static Rect whole() {
    float side=max(W,H);
    return {.5f,.5f,side/W,side/H,0};
}

static float overlap(const Rect &a,const Rect &b) {
    float w=min(a.x+a.w/2,b.x+b.w/2)-max(a.x-a.w/2,b.x-b.w/2),h=min(a.y+a.h/2,b.y+b.h/2)-max(a.y-a.h/2,b.y-b.h/2);
    if (w<=0 || h<=0) return 0;
    return w*h/(a.w*a.h+b.w*b.h-w*h);
}
static Rect box(const Found &f) { return {f.x+f.w/2,f.y+f.h/2,f.w,f.h,0}; }

// ---- Detection ----

// SsdAnchorsCalculator, TensorsToDetectionsCalculator, weighted NonMaxSuppressionCalculator and DetectionProjectionCalculator.
static vector<Found> detections(int net,int size,int keys,float limit) {
    const float *raw=netOutput(net,0),*scores=netOutput(net,1);
    vector<Found> all,out;
    for (int layer=0;layer<2;layer++) {
        int cells=size/(layer?16:8);
        for (int y=0;y<cells;y++) for (int x=0;x<cells;x++) for (int n=layer?6:2;n--;raw+=4+keys*2) {
            float score=1.f/(1.f+std::exp(-min(100.f,max(-100.f,*scores++))));
            if (score<.5f) continue;
            float ax=(x+.5f)/cells,ay=(y+.5f)/cells,cx=raw[0]/size+ax,cy=raw[1]/size+ay,w=raw[2]/size,h=raw[3]/size;
            Found f{score,cx-w/2,cy-h/2,(cx+w/2)-(cx-w/2),(cy+h/2)-(cy-h/2),{}};
            if (!(f.w>=0 && f.h>=0)) continue;
            for (int k=0;k<keys;k++) f.key[k][0]=raw[4+k*2]/size+ax,f.key[k][1]=raw[5+k*2]/size+ay;
            all.push_back(f);
        }
    }
    std::sort(all.begin(),all.end(),[](const Found &a,const Found &b){ return a.score>b.score; });
    Map map(whole());
    while (!all.empty()) {
        vector<Found> rest;
        Found best=all[0];
        float total=0,x0=0,y0=0,x1=0,y1=0,key[7][2]={};
        for (auto &f:all) {
            if (overlap(box(f),box(best))<=limit) { rest.push_back(f);continue; }
            total+=f.score;
            x0+=f.x*f.score;y0+=f.y*f.score;x1+=(f.x+f.w)*f.score;y1+=(f.y+f.h)*f.score;
            for (int k=0;k<keys;k++) for (int i:{0,1}) key[k][i]+=f.key[k][i]*f.score;
        }
        size_t before=all.size();
        if (rest.size()<before) {
            Point a=map(x0/total,y0/total),b=map(x1/total,y1/total);
            best={best.score,a.x,a.y,b.x-a.x,b.y-a.y,{}};
            for (int k=0;k<keys;k++) {
                Point p=map(key[k][0]/total,key[k][1]/total);
                best.key[k][0]=p.x;best.key[k][1]=p.y;
            }
            out.push_back(best);
        }
        if (rest.size()==before) break;
        all=std::move(rest);
    }
    return out;
}

// DetectionsToRectsCalculator. Upright is the angle between the two key points of an upright face or hand.
// The original passes 90 radians for hands. The models were shipped with that, so it stays.
static Rect region(const Found &f,int from,int to,float upright) {
    Rect r=box(f);
    r.angle=turn(upright-std::atan2(-(f.key[to][1]*H-f.key[from][1]*H),f.key[to][0]*W-f.key[from][0]*W));
    return r;
}

// ---- Face ----

static float low(Low &f,float value,float alpha) {
    f.smooth=f.used?alpha*value+(1.-alpha)*f.smooth:value;
    f.used=true;
    f.raw=value;
    return f.smooth;
}

// LandmarksSmoothingCalculator with a one euro filter
static void steady(Point *points,int64_t ms) {
    int64_t now=ms*1000000;
    if (!filtered) memset(filters,0,sizeof filters);
    else if (now<=filtered) return;
    double rate=1/((now-filtered)*1e-9);
    filtered=now;
    auto alpha=[&](double cutoff){ return 1/(1+1/(2*M_PI*cutoff)*rate); };
    float x0=INFINITY,x1=-INFINITY,y0=INFINITY,y1=-INFINITY,speed=alpha(1);
    for (int i=0;i<Landmarks;i++) {
        x0=min(x0,points[i].x*W);x1=max(x1,points[i].x*W);
        y0=min(y0,points[i].y*H);y1=max(y1,points[i].y*H);
    }
    float scale=1/(((x1-x0)+(y1-y0))/2);
    for (int i=0;i<Landmarks;i++) for (int k=0;k<3;k++) {
        float &v=k==0?points[i].x:k==1?points[i].y:points[i].z;
        Filter &f=filters[i][k];
        float size=k==1?H:W,value=v*size;
        double change=f.value.used?(double(value)-f.value.raw)*scale*rate:0;
        v=low(f.value,value,alpha(.05f+80.*std::fabs(low(f.speed,change,speed))))/size;
    }
}

// Rotation and scale that best place the canonical face on these points, then the move.
static float procrustes(const double (*points)[3],double *out) {
    double total=0,centre[3]={},m[3][3]={},spread=0;
    for (auto &w:weights) {
        total+=w.second;
        for (int i=0;i<3;i++) centre[i]+=canonical[w.first*5+i]*double(w.second);
    }
    for (double &c:centre) c/=total;
    for (size_t n=0;n<weights.size();n++) for (int j=0;j<3;j++) {
        double source=canonical[weights[n].first*5+j],away=(source-centre[j])*weights[n].second;
        spread+=away*source;
        for (int i=0;i<3;i++) m[i][j]+=points[n][i]*away;
    }
    // Horn's quaternion gives the same rotation as MediaPipe's SVD. Jacobi turns find its largest eigenvector.
    double a[4][4]={{m[0][0]+m[1][1]+m[2][2],m[2][1]-m[1][2],m[0][2]-m[2][0],m[1][0]-m[0][1]},
        {0,m[0][0]-m[1][1]-m[2][2],m[0][1]+m[1][0],m[0][2]+m[2][0]},{0,0,m[1][1]-m[0][0]-m[2][2],m[1][2]+m[2][1]},{0,0,0,m[2][2]-m[0][0]-m[1][1]}},v[4][4]={};
    for (int i=0;i<4;i++) { v[i][i]=1; for (int j=0;j<i;j++) a[i][j]=a[j][i]; }
    for (int sweep=0;sweep<12;sweep++) for (int p=0;p<3;p++) for (int q=p+1;q<4;q++) {
        double angle=.5*std::atan2(2*a[p][q],a[q][q]-a[p][p]),c=std::cos(angle),s=std::sin(angle);
        for (int k=0;k<4;k++) { double x=a[k][p],y=a[k][q]; a[k][p]=c*x-s*y;a[k][q]=s*x+c*y; }
        for (int k=0;k<4;k++) { double x=a[p][k],y=a[q][k]; a[p][k]=c*x-s*y;a[q][k]=s*x+c*y; }
        for (int k=0;k<4;k++) { double x=v[k][p],y=v[k][q]; v[k][p]=c*x-s*y;v[k][q]=s*x+c*y; }
    }
    int best=0;
    for (int i=1;i<4;i++) if (a[i][i]>a[best][best]) best=i;
    double w=v[0][best],x=v[1][best],y=v[2][best],z=v[3][best];
    double r[3][3]={{w*w+x*x-y*y-z*z,2*(x*y-w*z),2*(x*z+w*y)},{2*(x*y+w*z),w*w-x*x+y*y-z*z,2*(y*z-w*x)},{2*(x*z-w*y),2*(y*z+w*x),w*w-x*x-y*y+z*z}};
    double fit=0;
    for (int i=0;i<3;i++) for (int j=0;j<3;j++) fit+=r[i][j]*m[i][j];
    double scale=fit/spread;
    for (int i=0;i<3;i++) {
        double move=0;
        for (size_t n=0;n<weights.size();n++) {
            double at=0;
            for (int j=0;j<3;j++) at+=r[i][j]*canonical[weights[n].first*5+j];
            move+=(points[n][i]-scale*at)*weights[n].second;
        }
        for (int j=0;j<3;j++) out[j*4+i]=scale*r[i][j];
        out[12+i]=move/total;
        out[i*4+3]=0;
    }
    out[15]=1;
    return scale;
}

// The face geometry pipeline, with its default camera: 63 degrees high, near plane at 1 cm.
static void pose(const Point *points,float *matrix) {
    double top=std::tan(.5*63*M_PI/180),wide=2*top*W/H,depth=0,screen[Landmarks][3],placed[Landmarks][3],out[16];
    for (int i=0;i<468;i++) depth+=points[i].z*wide/468;
    for (size_t n=0;n<weights.size();n++) {
        const Point &p=points[weights[n].first];
        screen[n][0]=p.x*wide-wide/2;
        screen[n][1]=(1.-p.y)*2*top-top;
        screen[n][2]=p.z*wide;
        for (int i=0;i<3;i++) placed[n][i]=i==2?-screen[n][i]:screen[n][i];
    }
    double scale=1;
    for (int pass=0;pass<2;pass++) {
        scale*=procrustes(placed,out);
        for (size_t n=0;n<weights.size();n++) {
            double z=(screen[n][2]-depth+1)/scale;
            placed[n][0]=screen[n][0]*z;placed[n][1]=screen[n][1]*z;placed[n][2]=-z;
        }
    }
    procrustes(placed,out);
    for (int i=0;i<16;i++) matrix[i]=out[i];
}

static void readFace(Point *points,int64_t ms,float *matrix) {
    Map map(face);
    const float *raw=netOutput(FaceMesh,0);
    float x0=INFINITY,x1=std::numeric_limits<float>::min(),y0=INFINITY,y1=x1;
    for (int i=0;i<Landmarks;i++,raw+=3) {
        Point p=points[i]=map(raw[0]/256,raw[1]/256,raw[2]/256);
        x0=min(x0,p.x);x1=max(x1,p.x);y0=min(y0,p.y);y1=max(y1,p.y);
    }
    Found next{0,x0,y0,x1-x0,y1-y0,{{points[33].x,points[33].y},{points[263].x,points[263].y}}};
    face=grow(region(next,0,1,0),1.5f,0,true);
    steady(points,ms);
    pose(points,matrix);
    float *input=netInput(FaceShapes);
    for (int i:Subset) { *input++=points[i].x*W;*input++=points[i].y*H; }
}

// ---- Hands ----

struct Hand { Rect from,next; Point image[21],world[21]; Category side; float x,y; };

static float away(const Point &p,const Point &q) { return std::hypot((p.x-q.x)*W,(p.y-q.y)*H); }
static float palmSize(const Point *p) { return max(max(away(p[0],p[5]),away(p[5],p[17])),away(p[17],p[0])); }

static bool readHand(int net,Hand &hand,const Track *before) {
    const float *raw=netOutput(net,0),*world=netOutput(net,3);
    Map map(hand.from);
    map.z=hand.from.w; // Only the face graph counts the rotation in its depth.
    float c=std::cos(hand.from.angle),s=std::sin(hand.from.angle);
    Point *p=hand.image;
    for (int i=0;i<21;i++,raw+=3,world+=3) {
        p[i]=map(raw[0]/224,raw[1]/224,raw[2]/224/.4f);
        hand.world[i]={};
        hand.world[i].x=c*world[0]-s*world[1];hand.world[i].y=s*world[0]+c*world[1];hand.world[i].z=world[2];
    }
    hand.x=(p[0].x+p[5].x+p[9].x+p[13].x+p[17].x)/5;
    hand.y=(p[0].y+p[5].y+p[9].y+p[13].y+p[17].y)/5;
    // A hand that is already followed may blur. A mouth can pass for a new hand.
    bool onFace=std::fabs(hand.x-face.x)<face.w/3 && std::fabs(hand.y-face.y)<face.h/3;
    if (!(*netOutput(net,1)>(before?onFace?.5f:.2f:onFace?.8f:.5f))) return false;
    float right=*netOutput(net,2),left=1.-right;
    hand.side=left>right?Category{1,left,"Left","Left"}:Category{0,right,"Right","Right"};

    // HandLandmarksToRectCalculator
    float x=((p[5].x+p[13].x)/2+p[9].x)/2*W,y=((p[5].y+p[13].y)/2+p[9].y)/2*H;
    float angle=turn(Pi*.5f-std::atan2(-(y-p[0].y*H),x-p[0].x*W)),back=turn(-angle);
    auto bounds=[&](auto at) {
        // Starting the maximum just above zero matches the original.
        float x0=INFINITY,x1=std::numeric_limits<float>::min(),y0=INFINITY,y1=x1;
        for (int i:{0,1,2,3,5,6,9,10,13,14,17,18}) {
            auto q=at(p[i]);
            x0=min(x0,q.first);x1=max(x1,q.first);y0=min(y0,q.second);y1=max(y1,q.second);
        }
        return Rect{(x1+x0)/2,(y1+y0)/2,x1-x0,y1-y0,0};
    };
    Rect flat=bounds([](const Point &q){ return std::make_pair(q.x,q.y); });
    Rect turned=bounds([&](const Point &q) {
        float x=(q.x-flat.x)*W,y=(q.y-flat.y)*H;
        return std::make_pair(x*std::cos(back)-y*std::sin(back),x*std::sin(back)+y*std::cos(back));
    });
    hand.next=grow({(turned.x*std::cos(angle)-turned.y*std::sin(angle)+W*flat.x)/W,(turned.x*std::sin(angle)+turned.y*std::cos(angle)+H*flat.y)/H,
        turned.w/W,turned.h/H,angle},2,-.1f,true);
    if (before) {
        // Look where a moving hand is going, in a slightly larger region.
        Rect &next=hand.next;
        float dx=.7f*(hand.x-before->x),dy=.7f*(hand.y-before->y),wider=1+.3f*min(1.f,2*std::hypot(dx*W,dy*H)/(next.w*W));
        next.x+=max(-.3f*next.w,min(.3f*next.w,dx));
        next.y+=max(-.3f*next.h,min(.3f*next.h,dy));
        next.w*=wider;next.h*=wider;
    }
    return true;
}

// HandLandmarksDeduplicationCalculator
static bool same(const Hand &a,const Hand &b) {
    auto bounds=[](const Point *p) {
        auto x=std::minmax_element(p,p+21,[](const Point &a,const Point &b){ return a.x<b.x; });
        auto y=std::minmax_element(p,p+21,[](const Point &a,const Point &b){ return a.y<b.y; });
        float w=x.second->x-x.first->x,h=y.second->y-y.first->y;
        return Rect{x.first->x+w/2,y.first->y+h/2,w,h,0};
    };
    float limit=max(palmSize(a.image),palmSize(b.image))*.2f;
    int close=0;
    for (int i=0;i<21;i++) close+=away(a.image[i],b.image[i])<limit;
    return close>=10 && overlap(bounds(a.image),bounds(b.image))>.2f;
}

// MediaPipe compares regions here, which refuses a hand close to the other one.
static bool same(const Hand &a,const Found &palm) {
    float sum=0;
    int k=0;
    for (int i:{0,5,9,13,17,1,2}) {
        Point p{};
        p.x=palm.key[k][0];p.y=palm.key[k++][1];
        sum+=away(a.image[i],p)/7;
    }
    return sum<palmSize(a.image)/2;
}

// ---- One picture ----

bool gpuTrack(const uint8_t *rgba,int width,int height,int64_t ms,bool wantHands,FaceResult &f,HandResult &h) {
    static Point points[Landmarks];
    static Points faceList,handList[2],worldList[2];
    static Category shapes[52];
    static Categories shapeList,sideList[2];
    static float matrix[16];
    static Matrix matrixList;
    static Hand found[2];
    W=width;H=height;
    if (wantHands && !handsOpen) {
        if (!openModels(L"hand_landmarker.task",{{HandFind,"hand_detector.tflite"},{HandMesh,"hand_landmarks_detector.tflite"}})) return false;
        handsOpen=true;
    }
    rgba=light(rgba);
    bool faceSeen=hasFace;
    if (!hasFace) {
        if (!netRun(rgba,W,H,{{FaceFind,crop(whole(),128)}})) return false;
        rgba=nullptr;
        auto faces=detections(FaceFind,128,6,.5f);
        if ((faceSeen=!faces.empty())) face=grow(region(faces[0],0,1,0),1.5f,0,false);
        else {
            filtered=0;
            // A hand in front of the face hides it, so hands go on for a while without one.
            if (ms-faceAt>2000) { hands.clear();return true; }
        }
    }

    // The regions come from the last picture, so face and hands can go to the graphics card together.
    vector<Job> jobs;
    if (faceSeen) jobs.push_back({FaceMesh,crop(face,256)});
    size_t known=wantHands?hands.size():0;
    for (size_t i=0;i<known;i++) jobs.push_back({HandMesh+int(i),crop(hands[i].crop,224)});
    // Beside one steady hand, every other picture is enough to notice the second.
    searched=wantHands && known<2 && (!known || ms-lostAt<=300 || !searched);
    if (searched) jobs.push_back({HandFind,crop(whole(),192)});
    if (jobs.empty()) return true;
    if (!netRun(rgba,W,H,jobs)) return false;
    hasFace=faceSeen && 1/(1+std::exp(-*netOutput(FaceMesh,1)))>.5f;
    jobs.clear();
    if (hasFace) {
        faceAt=ms;
        readFace(points,ms,matrix);
        jobs.push_back({FaceShapes,{}});
    } else filtered=0;

    uint32_t count=0;
    auto add=[&](int net,const Rect &from,const Track *before) {
        found[count].from=from;
        if (readHand(net,found[count],before) && !(count && same(found[0],found[1]))) count++;
    };
    vector<Rect> fresh;
    if (wantHands) {
        for (size_t i=0;i<known;i++) add(HandMesh+int(i),hands[i].crop,&hands[i]);
        if (count<known) {
            // Look for a hand that was just lost in the same picture.
            if (!searched && !netRun(nullptr,W,H,{{HandFind,crop(whole(),192)}})) return false;
            searched=true;
            lostAt=ms;
        }
        if (searched) for (auto &palm:detections(HandFind,192,7,.3f)) {
            if (count+fresh.size()==2) break;
            if (count && same(found[0],palm)) continue;
            fresh.push_back(grow(region(palm,0,2,90),2.6f,-.5f,true));
            jobs.push_back({HandMesh+int(fresh.size())-1,crop(fresh.back(),224)});
        }
    }
    if (!jobs.empty() && !netRun(nullptr,W,H,jobs)) return false;
    if (hasFace) {
        const float *scores=netOutput(FaceShapes,0);
        for (int i=0;i<52;i++) shapes[i]={i,scores[i],Shapes[i],nullptr};
        faceList={points,Landmarks};
        shapeList={shapes,52};
        matrixList={4,4,matrix};
        f={&faceList,1,&shapeList,1,&matrixList,1};
    }
    if (!wantHands) return true;

    for (size_t i=0;i<fresh.size();i++) add(HandMesh+int(i),fresh[i],nullptr);
    hands.clear();
    for (uint32_t i=0;i<count;i++) {
        hands.push_back({found[i].next,found[i].x,found[i].y});
        handList[i]={found[i].image,21};
        worldList[i]={found[i].world,21};
        sideList[i]={&found[i].side,1};
    }
    h={sideList,count,handList,count,worldList,count};
    return true;
}
