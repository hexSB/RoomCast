// Runs the TFLite models on Windows' own DirectML, with their weights and full precision unchanged.
#define WIDL_EXPLICIT_AGGREGATE_RETURNS
#define DML_TARGET_VERSION 0x2100
#include "tracker-net.h"
#include <windows.h>
#include <d3dcompiler.h>
#include <dxgi1_6.h>
#include <wrl/client.h>
#include <DirectML.h>
#include <algorithm>
#include <array>
#include <cfloat>
#include <chrono>
#include <cmath>
#include <cstring>
#include <deque>
#include <memory>

using Microsoft::WRL::ComPtr;
using std::vector;
#define UUID(type,a,b,c,...) __CRT_UUID_DECL(type,a,b,c,__VA_ARGS__)
UUID(IDMLDevice1,0xa0884f9a,0xd2be,0x4355,0xaa,0x5d,0x59,0x01,0x28,0x1a,0xd1,0xd2)
UUID(IDMLOperator,0x26caae7a,0x3081,0x4633,0x95,0x81,0x22,0x6f,0xbe,0x57,0x69,0x5d)
UUID(IDMLCompiledOperator,0x6b15e56a,0xbf5c,0x4902,0x92,0xd8,0xda,0x3a,0x65,0x0a,0xfe,0xa4)
UUID(IDMLOperatorInitializer,0x427c1113,0x435c,0x469c,0x86,0x76,0x4d,0x5d,0xd0,0x72,0xf8,0x13)
UUID(IDMLBindingTable,0x29c687dc,0xde74,0x4e3b,0xab,0x00,0x11,0x68,0xf2,0xfc,0x3c,0xfc)
UUID(IDMLCommandRecorder,0xe6857a76,0x2e3e,0x4fdd,0xbf,0xf4,0x5d,0x2b,0xa1,0x0f,0xb4,0x53)

// OpenCV's warpPerspective as MediaPipe uses it: positions in 1/32 pixels and whole-number colours.
static const char Shader[]=R"(
ByteAddressBuffer picture:register(t0);
RWByteAddressBuffer result:register(u0);
cbuffer Constants:register(b0) { float2 start,right,down; int2 size; uint side; int face,edge; };
uint3 pixel(int2 p) {
    if (edge==0 && any(p!=clamp(p,0,size-1))) return 0;
    p=clamp(p,0,size-1);
    return picture.Load((p.y*size.x+p.x)*4)>>uint3(0,8,16)&255;
}
[numthreads(8,8,1)] void main(uint2 id:SV_DispatchThreadID) {
    precise float2 at=start+id.x*right+id.y*down;
    int2 p=int2(round(at*32)),q=p>>5;
    uint2 b=p&31,a=32-b;
    uint3 sum=a.x*a.y*pixel(q)+b.x*a.y*pixel(q+int2(1,0))+a.x*b.y*pixel(q+int2(0,1))+b.x*b.y*pixel(q+1);
    precise float3 v=float3(sum+512>>10)/(face?127.5:255)-(face?1:0);
    for (uint c=0;c<3;c++) result.Store(((c*side+id.y)*side+id.x)*4,asuint(v[c]));
})";
struct Constants { Crop crop; int width,height; UINT side; int face,edge; };

using Size=std::array<UINT,4>; // Batch, height, width, channels.
// Something the graph computes. Negative nodes are its inputs: -1 is the picture and the rest are weights.
struct Value { int node; Size size,stride; };

struct Net {
    ComPtr<IDMLCompiledOperator> op;
    ComPtr<ID3D12Resource> stored,scratch,input,output,back,send;
    ComPtr<ID3D12DescriptorHeap> heap;
    ComPtr<IDMLBindingTable> table;
    ComPtr<ID3D12CommandAllocator> memory;
    ComPtr<ID3D12GraphicsCommandList> list; // Empty until recorded.
    UINT side,inputCount;
    UINT64 inputSize;
    vector<DML_BUFFER_BINDING> outputs;
    uint8_t *sent,*received;
};

static ComPtr<ID3D12Device> device;
static ComPtr<IDMLDevice1> dml;
static ComPtr<IDMLCommandRecorder> recorder;
static ComPtr<ID3D12CommandQueue> queue;
static ComPtr<ID3D12Fence> fence;
static ComPtr<ID3D12RootSignature> root;
static ComPtr<ID3D12PipelineState> cropper;
static ComPtr<ID3D12Resource> picture;
static uint8_t *pixels;
static UINT64 ticket;
static HANDLE done;
static std::unique_ptr<Net> nets[NetCount];

template<class T> static T load(const uint8_t *at) { T v;memcpy(&v,at,sizeof v);return v; }
template<class T> static T proc(const wchar_t *dll,const char *name) {
    HMODULE library=LoadLibraryExW(dll,nullptr,LOAD_LIBRARY_SEARCH_SYSTEM32);
    return library?reinterpret_cast<T>(GetProcAddress(library,name)):nullptr;
}

static ComPtr<ID3D12Resource> buffer(UINT64 size,D3D12_HEAP_TYPE type,uint8_t **mapped=nullptr) {
    bool local=type==D3D12_HEAP_TYPE_DEFAULT;
    D3D12_HEAP_PROPERTIES heap{type,D3D12_CPU_PAGE_PROPERTY_UNKNOWN,D3D12_MEMORY_POOL_UNKNOWN,1,1};
    D3D12_RESOURCE_DESC desc{D3D12_RESOURCE_DIMENSION_BUFFER,0,size,1,1,1,DXGI_FORMAT_UNKNOWN,{1,0},D3D12_TEXTURE_LAYOUT_ROW_MAJOR,
        local?D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS:D3D12_RESOURCE_FLAG_NONE};
    ComPtr<ID3D12Resource> made;
    HRESULT failed=device->CreateCommittedResource(&heap,D3D12_HEAP_FLAG_NONE,&desc,
        local?D3D12_RESOURCE_STATE_COMMON:type==D3D12_HEAP_TYPE_UPLOAD?D3D12_RESOURCE_STATE_GENERIC_READ:D3D12_RESOURCE_STATE_COPY_DEST,nullptr,IID_PPV_ARGS(&made));
    if (!failed && mapped) failed=made->Map(0,nullptr,reinterpret_cast<void **>(mapped));
    return failed?nullptr:made;
}

static bool submit(const vector<ID3D12CommandList *> &lists) {
    queue->ExecuteCommandLists(UINT(lists.size()),lists.data());
    if (queue->Signal(fence.Get(),++ticket) || fence->SetEventOnCompletion(ticket,done)) return false;
    // A lost device reports the largest value.
    return WaitForSingleObject(done,3000)==WAIT_OBJECT_0 && fence->GetCompletedValue()==ticket;
}

bool netStart(int choice) {
    netClose();
    auto factoryOf=proc<HRESULT(WINAPI *)(UINT,REFIID,void **)>(L"dxgi.dll","CreateDXGIFactory2");
    auto deviceOf=proc<PFN_D3D12_CREATE_DEVICE>(L"d3d12.dll","D3D12CreateDevice");
    auto dmlOf=proc<HRESULT(WINAPI *)(ID3D12Device *,DML_CREATE_DEVICE_FLAGS,REFIID,void **)>(L"DirectML.dll","DMLCreateDevice");
    auto rootOf=proc<PFN_D3D12_SERIALIZE_ROOT_SIGNATURE>(L"d3d12.dll","D3D12SerializeRootSignature");
    auto compile=proc<pD3DCompile>(L"d3dcompiler_47.dll","D3DCompile");
    ComPtr<IDXGIFactory6> factory;
    ComPtr<IDXGIAdapter1> adapter;
    DXGI_ADAPTER_DESC1 info;
    if (GetSystemMetrics(SM_REMOTESESSION) || !factoryOf || !deviceOf || !dmlOf || !rootOf || !compile || factoryOf(0,IID_PPV_ARGS(&factory))) return false;
    if (factory->EnumAdapterByGpuPreference(choice,DXGI_GPU_PREFERENCE_MINIMUM_POWER,IID_PPV_ARGS(&adapter)) || adapter->GetDesc1(&info)) return false;
    // From here on a failure leaves no device, so that the caller tries the next card.
    if (info.Flags&DXGI_ADAPTER_FLAG_SOFTWARE || deviceOf(adapter.Get(),D3D_FEATURE_LEVEL_11_0,IID_PPV_ARGS(&device))) return true;
    D3D12_COMMAND_QUEUE_DESC line{D3D12_COMMAND_LIST_TYPE_COMPUTE,D3D12_COMMAND_QUEUE_PRIORITY_NORMAL,D3D12_COMMAND_QUEUE_FLAG_NONE,0};
    D3D12_ROOT_PARAMETER parameters[3]={};
    parameters[0].ParameterType=D3D12_ROOT_PARAMETER_TYPE_CBV;
    parameters[1].ParameterType=D3D12_ROOT_PARAMETER_TYPE_SRV;
    parameters[2].ParameterType=D3D12_ROOT_PARAMETER_TYPE_UAV;
    D3D12_ROOT_SIGNATURE_DESC layout{3,parameters,0,nullptr,D3D12_ROOT_SIGNATURE_FLAG_NONE};
    ComPtr<ID3DBlob> blob,code;
    D3D12_COMPUTE_PIPELINE_STATE_DESC state{};
    bool ok=!dmlOf(device.Get(),DML_CREATE_DEVICE_FLAG_NONE,IID_PPV_ARGS(&dml)) && !dml->CreateCommandRecorder(IID_PPV_ARGS(&recorder))
        && !device->CreateCommandQueue(&line,IID_PPV_ARGS(&queue)) && !device->CreateFence(0,D3D12_FENCE_FLAG_NONE,IID_PPV_ARGS(&fence))
        && !rootOf(&layout,D3D_ROOT_SIGNATURE_VERSION_1,&blob,nullptr)
        && !device->CreateRootSignature(0,blob->GetBufferPointer(),blob->GetBufferSize(),IID_PPV_ARGS(&root))
        && !compile(Shader,sizeof Shader-1,nullptr,nullptr,nullptr,"main","cs_5_0",0,0,&code,nullptr);
    if (ok) {
        state.pRootSignature=root.Get();
        state.CS={code->GetBufferPointer(),code->GetBufferSize()};
        ok=!device->CreateComputePipelineState(&state,IID_PPV_ARGS(&cropper));
    }
    ticket=0;
    done=CreateEventW(nullptr,FALSE,FALSE,nullptr);
    if (!ok) netClose();
    return true;
}

void netClose() {
    for (auto &n:nets) n.reset();
    picture.Reset();cropper.Reset();root.Reset();fence.Reset();queue.Reset();recorder.Reset();dml.Reset();device.Reset();
    if (done) CloseHandle(done);
    done=nullptr;
}

// ---- Reading a model ----

// A flatbuffer table. The numbers of its fields come from TFLite's schema.
struct Table {
    const uint8_t *at;
    const uint8_t *field(int id) const {
        const uint8_t *index=at-load<int32_t>(at);
        int offset=4+id*2<load<uint16_t>(index)?load<uint16_t>(index+4+id*2):0;
        return offset?at+offset:nullptr;
    }
    const uint8_t *follow(int id) const { const uint8_t *f=field(id);return f?f+load<uint32_t>(f):nullptr; }
    int byte(int id) const { const uint8_t *f=field(id);return f?*f:0; }
    int number(int id) const { const uint8_t *f=field(id);return f?load<int32_t>(f):0; }
    vector<int> numbers(int id) const {
        const uint8_t *f=follow(id);
        vector<int> all(f?load<uint32_t>(f):0);
        if (f) memcpy(all.data(),f+4,all.size()*4);
        return all;
    }
    vector<Table> tables(int id) const {
        const uint8_t *f=follow(id);
        vector<Table> all(f?load<uint32_t>(f):0);
        for (auto &t:all) f+=4,t.at=f+load<uint32_t>(f);
        return all;
    }
};

static float half(uint16_t h) {
    uint32_t bits=(h&0x7fffu)<<13,sign=(h&0x8000u)<<16;
    float v=load<float>(reinterpret_cast<uint8_t *>(&bits))*0x1p112f;
    memcpy(&bits,&v,4);
    bits|=sign;
    return load<float>(reinterpret_cast<uint8_t *>(&bits));
}

static Size packed(const Size &s) { return {s[1]*s[2]*s[3],s[2]*s[3],s[3],1}; } // As TFLite stores it.
static Size planar(const Size &s) { return {s[1]*s[2]*s[3],s[2],1,s[1]*s[2]}; } // As DirectML prefers it.
static bool isPacked(const Value &v) {
    Size p=packed(v.size);
    for (int i=0;i<4;i++) if (v.size[i]>1 && v.stride[i]!=p[i]) return false;
    return true;
}
static const int Place[4]={0,2,3,1}; // DirectML's order is batch, channels, height, width.

struct Tensor {
    UINT size[4],stride[4];
    DML_BUFFER_TENSOR_DESC buffer;
    DML_TENSOR_DESC desc{DML_TENSOR_TYPE_BUFFER,&buffer};
    explicit Tensor(const Value &v) {
        UINT64 last=0;
        for (int i=0;i<4;i++) {
            size[Place[i]]=v.size[i];stride[Place[i]]=v.stride[i];
            last+=UINT64(v.size[i]-1)*v.stride[i];
        }
        buffer={DML_TENSOR_DATA_TYPE_FLOAT32,v.node<-1?DML_TENSOR_FLAG_OWNED_BY_DML:DML_TENSOR_FLAG_NONE,4,size,stride,(last+1)*4,0};
    }
    Tensor(const Tensor &)=delete;
};

struct Graph {
    vector<ComPtr<IDMLOperator>> nodes;
    vector<DML_INPUT_GRAPH_EDGE_DESC> inputs;
    vector<DML_INTERMEDIATE_GRAPH_EDGE_DESC> links;
    vector<DML_OUTPUT_GRAPH_EDGE_DESC> outputs;
    UINT inputCount=1;
    bool ok=true;

    Value next(const Size &size) const { return {int(nodes.size()),size,planar(size)}; }
    void add(DML_OPERATOR_TYPE type,const void *desc,const vector<Value> &from) {
        DML_OPERATOR_DESC op{type,desc};
        ComPtr<IDMLOperator> made;
        ok=ok && !dml->CreateOperator(&op,IID_PPV_ARGS(&made));
        for (UINT i=0;i<from.size();i++) {
            if (from[i].node<0) inputs.push_back({UINT(-1-from[i].node),UINT(nodes.size()),i,nullptr});
            else links.push_back({UINT(from[i].node),0,UINT(nodes.size()),i,nullptr});
        }
        nodes.push_back(made);
    }
    // Every operator with one input starts its description with the same two fields.
    Value one(DML_OPERATOR_TYPE type,const Value &a,const DML_SCALE_BIAS *scale=nullptr,const Size *stride=nullptr) {
        Value out=next(a.size);
        if (stride) out.stride=*stride;
        Tensor x(a),y(out);
        DML_ELEMENT_WISE_IDENTITY_OPERATOR_DESC desc{&x.desc,&y.desc,scale};
        add(type,&desc,{a});
        return out;
    }
    // The same goes for the ones with two inputs.
    Value two(DML_OPERATOR_TYPE type,Value a,Value b) {
        Size size;
        for (int i=0;i<4;i++) {
            size[i]=a.size[i]>1?a.size[i]:b.size[i];
            for (Value *v:{&a,&b}) if (v->size[i]<size[i]) v->size[i]=size[i],v->stride[i]=0;
        }
        Value out=next(size);
        Tensor x(a),y(b),z(out);
        DML_ELEMENT_WISE_ADD_OPERATOR_DESC desc{&x.desc,&y.desc,&z.desc};
        add(type,&desc,{a,b});
        return out;
    }
    Value pack(const Value &a) {
        Size stride=packed(a.size);
        return one(DML_OPERATOR_ELEMENT_WISE_IDENTITY,a,nullptr,&stride);
    }
    Value clip(const Value &a,float low,float high) {
        Value out=next(a.size);
        Tensor x(a),y(out);
        DML_ELEMENT_WISE_CLIP_OPERATOR_DESC desc{&x.desc,&y.desc,nullptr,low,high};
        add(DML_OPERATOR_ELEMENT_WISE_CLIP,&desc,{a});
        return out;
    }
    ComPtr<IDMLCompiledOperator> compile() {
        vector<DML_OPERATOR_GRAPH_NODE_DESC> ops;
        vector<DML_GRAPH_NODE_DESC> all;
        vector<DML_GRAPH_EDGE_DESC> in,out,mid;
        for (auto &n:nodes) ops.push_back({n.Get(),nullptr});
        for (auto &o:ops) all.push_back({DML_GRAPH_NODE_TYPE_OPERATOR,&o});
        for (auto &e:inputs) in.push_back({DML_GRAPH_EDGE_TYPE_INPUT,&e});
        for (auto &e:links) mid.push_back({DML_GRAPH_EDGE_TYPE_INTERMEDIATE,&e});
        for (auto &e:outputs) out.push_back({DML_GRAPH_EDGE_TYPE_OUTPUT,&e});
        DML_GRAPH_DESC desc{inputCount,UINT(out.size()),UINT(all.size()),all.data(),UINT(in.size()),in.data(),UINT(out.size()),out.data(),UINT(mid.size()),mid.data()};
        ComPtr<IDMLCompiledOperator> made;
        // The drivers' own versions of the operators were no faster and took 150 MB more memory.
        if (ok) dml->CompileGraph(&desc,DML_EXECUTION_FLAG_DISABLE_META_COMMANDS,IID_PPV_ARGS(&made));
        return made;
    }
};

// Builds the graph and collects the weights, with where each one starts.
static bool read(const uint8_t *model,Graph &g,vector<float> &weights,vector<DML_BUFFER_BINDING> &places,Net &net) {
    Table file{model+load<uint32_t>(model)},main=file.tables(2)[0];
    vector<Table> tensors=main.tables(0),codes=file.tables(1),data=file.tables(4);
    vector<Value> values(tensors.size());
    vector<int> source(tensors.size());
    vector<bool> known(tensors.size());
    for (size_t i=0;i<source.size();i++) source[i]=int(i);
    auto rank=[&](int t){ return int(tensors[t].numbers(0).size()); };
    auto shape=[&](int t) {
        Size size{1,1,1,1};
        vector<int> s=tensors[t].numbers(0);
        for (size_t i=0;i<s.size();i++) size[4-s.size()+i]=s[i];
        return size;
    };
    auto integers=[&](int t) {
        const uint8_t *raw=data[tensors[t].number(2)].follow(0);
        vector<int> all(raw?load<uint32_t>(raw)/4:0);
        if (raw) memcpy(all.data(),raw+4,all.size()*4);
        return all;
    };
    places.push_back({});
    auto value=[&](int t)->Value {
        if (known[t]) return values[t];
        Table from=tensors[source[t]];
        const uint8_t *raw=data[from.number(2)].follow(0);
        Size size=shape(t);
        size_t count=size[0]*size[1]*size[2]*size[3],start=weights.size();
        bool small=from.byte(1)==1;
        if (!raw || from.byte(1)>1 || load<uint32_t>(raw)!=count*(small?2:4)) { g.ok=false;return {-1,size,packed(size)}; }
        for (size_t i=0;i<count;i++) weights.push_back(small?half(load<uint16_t>(raw+4+i*2)):load<float>(raw+4+i*4));
        places.push_back({nullptr,start*4,count*4});
        weights.resize((weights.size()+3)&~3); // Bindings start at multiples of 16 bytes.
        known[t]=true;
        return values[t]={-1-int(g.inputCount++),size,packed(size)};
    };
    int picture=main.numbers(1)[0];
    Size size=shape(picture);
    values[picture]={-1,size,rank(picture)==4?planar(size):packed(size)};
    known[picture]=true;
    net.side=rank(picture)==4?size[1]:0;
    net.inputSize=size[1]*size[2]*size[3]*4;

    for (Table op:main.tables(3)) {
        Table kind=codes[op.number(0)],options{op.follow(4)};
        int code=std::max(kind.byte(0),kind.number(3)),to=op.numbers(2)[0],fused=0;
        vector<int> in=op.numbers(1);
        if (code==6) { source[to]=in[0];continue; } // DEQUANTIZE
        Value x=value(in[0]),out=g.next(shape(to));
        const Size &size=out.size;
        // Windows slide with the picture padded as TFLite does it, with the odd pixel at the end.
        UINT stride[2]={1,1},window[2],start[2],end[2],ones[2]={1,1},zeros[4]={};
        auto slide=[&](int field,UINT height,UINT width) {
            if (field) stride[0]=options.number(field+1),stride[1]=options.number(field);
            window[0]=height;window[1]=width;
            for (int i=0;i<2;i++) {
                int pad=std::max(0,int((size[i+1]-1)*stride[i]+window[i])-int(x.size[i+1]));
                start[i]=pad/2;end[i]=pad-pad/2;
            }
        };
        switch (code) {
        case 3: case 4: case 9: { // CONV_2D, DEPTHWISE_CONV_2D, FULLY_CONNECTED
            Value filter=value(in[1]),bias=value(in[2]);
            int swap=code==3?0:code==4?3:2;
            std::swap(filter.size[0],filter.size[swap]);
            std::swap(filter.stride[0],filter.stride[swap]);
            slide(code==9?0:1,filter.size[1],filter.size[2]);
            Tensor a(x),f(filter),b(bias),y(out);
            DML_CONVOLUTION_OPERATOR_DESC desc{&a.desc,&f.desc,&b.desc,&y.desc,DML_CONVOLUTION_MODE_CROSS_CORRELATION,DML_CONVOLUTION_DIRECTION_FORWARD,
                2,stride,ones,start,end,zeros,code==4?size[3]:1,nullptr};
            g.add(DML_OPERATOR_CONVOLUTION,&desc,{x,filter,bias});
            fused=options.byte(code==3?3:code==4?4:0);
            break;
        }
        case 17: { // MAX_POOL_2D
            slide(1,options.number(4),options.number(3));
            Tensor a(x),y(out);
            DML_MAX_POOLING_OPERATOR_DESC desc{&a.desc,&y.desc,2,stride,window,start,end};
            g.add(DML_OPERATOR_MAX_POOLING,&desc,{x});
            break;
        }
        case 0: out=g.two(DML_OPERATOR_ELEMENT_WISE_ADD,x,value(in[1]));break;
        case 18: out=g.two(DML_OPERATOR_ELEMENT_WISE_MULTIPLY,x,value(in[1]));break;
        case 41: out=g.two(DML_OPERATOR_ELEMENT_WISE_SUBTRACT,x,value(in[1]));break;
        case 42: out=g.two(DML_OPERATOR_ELEMENT_WISE_DIVIDE,x,value(in[1]));break;
        case 54: out=g.two(DML_OPERATOR_ACTIVATION_PARAMETERIZED_RELU,x,value(in[1]));break;
        case 99: // SQUARED_DIFFERENCE
            out=g.two(DML_OPERATOR_ELEMENT_WISE_SUBTRACT,x,value(in[1]));
            out=g.two(DML_OPERATOR_ELEMENT_WISE_MULTIPLY,out,out);
            break;
        case 14: out=g.one(DML_OPERATOR_ACTIVATION_SIGMOID,x);break;
        case 19: out=x;fused=1;break; // RELU
        case 59: { // NEG
            DML_SCALE_BIAS minus{-1,0};
            out=g.one(DML_OPERATOR_ELEMENT_WISE_IDENTITY,x,&minus);
            break;
        }
        case 75: out=g.one(DML_OPERATOR_ELEMENT_WISE_SQRT,x);break;
        case 76: out=g.one(DML_OPERATOR_ELEMENT_WISE_RECIP,g.one(DML_OPERATOR_ELEMENT_WISE_SQRT,x));break;
        case 40: case 74: { // MEAN, SUM
            vector<UINT> axes;
            for (int axis:integers(in[1])) axes.push_back(Place[axis<0?axis+4:axis+4-rank(in[0])]);
            out.size=x.size; // DirectML keeps the dimensions it sums over.
            for (UINT axis:axes) for (int i=0;i<4;i++) if (UINT(Place[i])==axis) out.size[i]=1;
            out.stride=planar(out.size);
            Tensor a(x),y(out);
            DML_REDUCE_OPERATOR_DESC desc{code==40?DML_REDUCE_FUNCTION_AVERAGE:DML_REDUCE_FUNCTION_SUM,&a.desc,&y.desc,UINT(axes.size()),axes.data()};
            g.add(DML_OPERATOR_REDUCE,&desc,{x});
            break;
        }
        case 2: { // CONCATENATION
            vector<Value> from;
            std::deque<Tensor> parts;
            vector<DML_TENSOR_DESC> descs;
            for (int i:in) from.push_back(value(i)),parts.emplace_back(from.back()),descs.push_back(parts.back().desc);
            int axis=options.number(0);
            Tensor y(out);
            DML_JOIN_OPERATOR_DESC desc{UINT(descs.size()),descs.data(),&y.desc,UINT(Place[axis<0?axis+4:axis+4-rank(to)])};
            g.add(DML_OPERATOR_JOIN,&desc,from);
            break;
        }
        case 34: { // PAD
            UINT before[4]={},after[4]={};
            vector<int> pads=integers(in[1]);
            for (size_t i=0;i<pads.size()/2;i++) {
                int at=Place[4-pads.size()/2+i];
                before[at]=pads[i*2];after[at]=pads[i*2+1];
            }
            Tensor a(x),y(out);
            DML_PADDING_OPERATOR_DESC desc{&a.desc,&y.desc,DML_PADDING_MODE_CONSTANT,0,4,before,after};
            g.add(DML_OPERATOR_PADDING,&desc,{x});
            break;
        }
        case 45: { // STRIDED_SLICE
            UINT offsets[4]={},sizes[4],steps[4]={1,1,1,1};
            vector<int> begin=integers(in[1]);
            for (size_t i=0;i<begin.size();i++) if (!(options.number(0)>>i&1)) offsets[Place[4-begin.size()+i]]=begin[i];
            for (int step:integers(in[3])) g.ok&=step==1;
            for (int i=0;i<4;i++) sizes[Place[i]]=size[i];
            Tensor a(x),y(out);
            DML_SLICE_OPERATOR_DESC desc{&a.desc,&y.desc,4,offsets,sizes,steps};
            g.add(DML_OPERATOR_SLICE,&desc,{x});
            break;
        }
        case 23: { // RESIZE_BILINEAR
            float scales[4]={1,1,float(size[1])/x.size[1],float(size[2])/x.size[2]};
            Tensor a(x),y(out);
            DML_RESAMPLE_OPERATOR_DESC desc{&a.desc,&y.desc,DML_INTERPOLATION_MODE_LINEAR,4,scales};
            g.add(DML_OPERATOR_RESAMPLE,&desc,{x});
            break;
        }
        case 39: { // TRANSPOSE
            vector<int> order=integers(in[1]);
            out.node=x.node;
            for (int i=0;i<4;i++) out.stride[i]=x.stride[order[i]];
            break;
        }
        case 22: // RESHAPE
            if (!isPacked(x)) x=g.pack(x);
            out={x.node,size,packed(size)};
            break;
        default: g.ok=false;
        }
        if (fused==1 || fused==3) out=g.clip(out,0,fused==1?FLT_MAX:6);
        else if (fused) g.ok=false;
        values[to]=out;
        known[to]=true;
        if (!g.ok) return false;
    }
    UINT64 at=0;
    for (int t:main.numbers(2)) {
        Value v=isPacked(values[t])?values[t]:g.pack(values[t]);
        g.outputs.push_back({UINT(v.node),0,UINT(g.outputs.size()),nullptr});
        UINT64 size=v.size[0]*v.size[1]*v.size[2]*v.size[3]*4ull;
        net.outputs.push_back({nullptr,at,size});
        at+=(size+255)&~255ull;
    }
    return g.ok;
}

// ---- Running ----

// Microsoft's compiler returns this structure another way than MinGW, so call the ninth method by hand.
static DML_BINDING_PROPERTIES needs(IDMLDispatchable *op) {
    DML_BINDING_PROPERTIES p{};
    using Method=void *(STDMETHODCALLTYPE *)(IDMLDispatchable *,DML_BINDING_PROPERTIES *);
    (*reinterpret_cast<Method **>(op))[8](op,&p);
    return p;
}

static void barrier(ID3D12GraphicsCommandList *list,ID3D12Resource *of,D3D12_RESOURCE_STATES from,D3D12_RESOURCE_STATES to) {
    D3D12_RESOURCE_BARRIER b{};
    b.Type=from==to?D3D12_RESOURCE_BARRIER_TYPE_UAV:D3D12_RESOURCE_BARRIER_TYPE_TRANSITION;
    if (from==to) b.UAV.pResource=of;
    else b.Transition={of,D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,from,to};
    list->ResourceBarrier(1,&b);
}
static const auto Write=D3D12_RESOURCE_STATE_UNORDERED_ACCESS;

// Makes the descriptors, the working memory and an open command list for running op.
static bool prepare(Net &n,IDMLDispatchable *op) {
    DML_BINDING_PROPERTIES p=needs(op);
    D3D12_DESCRIPTOR_HEAP_DESC desc{D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV,std::max(1u,p.RequiredDescriptorCount),D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE,0};
    if (device->CreateDescriptorHeap(&desc,IID_PPV_ARGS(&n.heap)) || (p.TemporaryResourceSize && !(n.scratch=buffer(p.TemporaryResourceSize,D3D12_HEAP_TYPE_DEFAULT)))) return false;
    DML_BINDING_TABLE_DESC table{op,{},{},desc.NumDescriptors};
    n.heap->GetCPUDescriptorHandleForHeapStart(&table.CPUDescriptorHandle);
    n.heap->GetGPUDescriptorHandleForHeapStart(&table.GPUDescriptorHandle);
    if (dml->CreateBindingTable(&table,IID_PPV_ARGS(&n.table))) return false;
    DML_BUFFER_BINDING part{n.scratch.Get(),0,p.TemporaryResourceSize};
    DML_BINDING_DESC scratch{DML_BINDING_TYPE_BUFFER,&part};
    if (n.scratch) n.table->BindTemporaryResource(&scratch);
    return !device->CreateCommandAllocator(D3D12_COMMAND_LIST_TYPE_COMPUTE,IID_PPV_ARGS(&n.memory))
        && !device->CreateCommandList(0,D3D12_COMMAND_LIST_TYPE_COMPUTE,n.memory.Get(),nullptr,IID_PPV_ARGS(&n.list));
}
static void dispatch(Net &n,IDMLDispatchable *op) {
    n.list->SetDescriptorHeaps(1,n.heap.GetAddressOf());
    recorder->RecordDispatch(n.list.Get(),op,n.table.Get());
}

// Hands the weights to DirectML, which keeps them in its own layout in n.stored.
static bool store(Net &n,const vector<float> &weights,vector<DML_BUFFER_BINDING> &places) {
    Net once;
    ComPtr<IDMLOperatorInitializer> op;
    IDMLCompiledOperator *target=n.op.Get();
    UINT64 size=weights.size()*4,kept=needs(target).PersistentResourceSize;
    uint8_t *to;
    auto up=buffer(size,D3D12_HEAP_TYPE_UPLOAD,&to),local=buffer(size,D3D12_HEAP_TYPE_DEFAULT);
    if (!up || !local || dml->CreateOperatorInitializer(1,&target,IID_PPV_ARGS(&op)) || !prepare(once,op.Get())) return false;
    if (kept && !(n.stored=buffer(kept,D3D12_HEAP_TYPE_DEFAULT))) return false;
    memcpy(to,weights.data(),size);
    for (size_t i=1;i<places.size();i++) places[i].Buffer=local.Get();
    DML_BUFFER_ARRAY_BINDING all{UINT(places.size()),places.data()};
    DML_BUFFER_BINDING part{n.stored.Get(),0,kept};
    DML_BINDING_DESC in{DML_BINDING_TYPE_BUFFER_ARRAY,&all},out{kept?DML_BINDING_TYPE_BUFFER:DML_BINDING_TYPE_NONE,&part};
    once.table->BindInputs(1,&in);
    once.table->BindOutputs(1,&out);
    once.list->CopyBufferRegion(local.Get(),0,up.Get(),0,size);
    barrier(once.list.Get(),local.Get(),D3D12_RESOURCE_STATE_COPY_DEST,Write);
    dispatch(once,op.Get());
    return !once.list->Close() && submit({once.list.Get()});
}

// The same commands serve every frame. Only the constants in n.send change.
static bool record(Net &n) {
    if (!prepare(n,n.op.Get())) return false;
    DML_BUFFER_BINDING kept{n.stored.Get(),0,n.stored?n.stored->GetDesc().Width:0},in{n.input.Get(),0,n.inputSize};
    DML_BINDING_DESC stored{DML_BINDING_TYPE_BUFFER,&kept};
    vector<DML_BINDING_DESC> ins(n.inputCount,{DML_BINDING_TYPE_NONE,nullptr}),outs;
    ins[0]={DML_BINDING_TYPE_BUFFER,&in};
    for (auto &o:n.outputs) o.Buffer=n.output.Get(),outs.push_back({DML_BINDING_TYPE_BUFFER,&o});
    if (n.stored) n.table->BindPersistentResource(&stored);
    n.table->BindInputs(UINT(ins.size()),ins.data());
    n.table->BindOutputs(UINT(outs.size()),outs.data());
    if (n.side) {
        n.list->SetPipelineState(cropper.Get());
        n.list->SetComputeRootSignature(root.Get());
        n.list->SetComputeRootConstantBufferView(0,n.send->GetGPUVirtualAddress());
        n.list->SetComputeRootShaderResourceView(1,picture->GetGPUVirtualAddress());
        n.list->SetComputeRootUnorderedAccessView(2,n.input->GetGPUVirtualAddress());
        n.list->Dispatch(n.side/8,n.side/8,1);
        barrier(n.list.Get(),n.input.Get(),Write,Write);
    } else {
        n.list->CopyBufferRegion(n.input.Get(),0,n.send.Get(),0,n.inputSize);
        barrier(n.list.Get(),n.input.Get(),D3D12_RESOURCE_STATE_COPY_DEST,Write);
    }
    dispatch(n,n.op.Get());
    barrier(n.list.Get(),n.output.Get(),Write,D3D12_RESOURCE_STATE_COPY_SOURCE);
    n.list->CopyBufferRegion(n.back.Get(),0,n.output.Get(),0,n.back->GetDesc().Width);
    return !n.list->Close();
}

static bool allocate(Net &n) {
    UINT64 size=n.outputs.back().Offset+n.outputs.back().SizeInBytes;
    n.input=buffer(n.inputSize,D3D12_HEAP_TYPE_DEFAULT);
    n.output=buffer(size,D3D12_HEAP_TYPE_DEFAULT);
    n.back=buffer(size,D3D12_HEAP_TYPE_READBACK,&n.received);
    n.send=buffer(4096,D3D12_HEAP_TYPE_UPLOAD,&n.sent);
    return n.input && n.output && n.back && n.send;
}

bool netRun(const uint8_t *rgba,int width,int height,const vector<Job> &jobs) {
    static int w,h;
    if (rgba) {
        UINT64 size=width*4ull*height;
        w=width;h=height;
        if (!picture || picture->GetDesc().Width<size) {
            for (auto &n:nets) if (n) n->list.Reset(); // They point at the old one.
            if (!(picture=buffer(size,D3D12_HEAP_TYPE_UPLOAD,&pixels))) return false;
        }
        memcpy(pixels,rgba,size);
    }
    vector<ID3D12CommandList *> lists;
    for (auto &job:jobs) {
        Net &n=*nets[job.net];
        bool detector=job.net==FaceFind || job.net==HandFind;
        if (n.side) {
            Constants c{job.crop,w,h,n.side,job.net==FaceFind,!detector};
            memcpy(n.sent,&c,sizeof c);
        }
        if (!n.list && !record(n)) return false;
        lists.push_back(n.list.Get());
    }
    return submit(lists);
}

const float *netOutput(int net,int index) { return reinterpret_cast<const float *>(nets[net]->received+nets[net]->outputs[index].Offset); }
float *netInput(int net) { return reinterpret_cast<float *>(nets[net]->sent); }

// A pattern must give the same sum as TFLite, and soon enough to follow a camera with two hands.
static bool check(int id) {
    static const double Sums[]={110397.8,105798.1,8.705823,175389.5,4402.962};
    vector<uint8_t> pattern(256*256*4);
    for (int i=0;i<256*256;i++) pattern[i*4]=i,pattern[i*4+1]=i>>8,pattern[i*4+2]=i^i>>8;
    if (id==FaceShapes) for (int i=0;i<292;i++) netInput(id)[i]=100+i*37%101;
    float step=id==FaceShapes?0:256.f/nets[id]->side;
    double best=INFINITY,sum=0;
    for (int i=0;i<4;i++) {
        auto start=std::chrono::steady_clock::now();
        if (!netRun(pattern.data(),256,256,{{id,{0,0,step,0,0,step}}})) return false;
        best=std::min(best,std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-start).count());
    }
    for (UINT64 i=0;i<nets[id]->outputs[0].SizeInBytes/4;i++) sum+=netOutput(id,0)[i];
    return best<8 && std::fabs(sum/Sums[id]-1)<1e-3;
}

bool netOpen(int id,const uint8_t *model) {
    auto n=std::make_unique<Net>();
    Graph graph;
    vector<float> weights;
    vector<DML_BUFFER_BINDING> places;
    if (!device || !read(model,graph,weights,places,*n) || !(n->op=graph.compile()) || !store(*n,weights,places) || !allocate(*n)) return false;
    n->inputCount=graph.inputCount;
    if (id==HandMesh) {
        auto other=std::make_unique<Net>();
        other->op=n->op;other->stored=n->stored;other->side=n->side;
        other->inputCount=n->inputCount;other->inputSize=n->inputSize;other->outputs=n->outputs;
        if (!allocate(*other)) return false;
        nets[HandMesh2]=std::move(other);
    }
    nets[id]=std::move(n);
    return check(id);
}
