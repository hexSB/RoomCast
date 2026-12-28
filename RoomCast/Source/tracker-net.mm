// tracker-net.h on the Mac: runs the TFLite models with Metal, with their weights and full precision unchanged.
#include "../Windows/tracker-net.h"
#include "../Windows/tflite.h"
#import <MetalPerformanceShadersGraph/MetalPerformanceShadersGraph.h>
#include <cmath>
#include <numeric>

// The same picture sampling as the shader in ../Windows/tracker-net.cpp, with the channels last.
static NSString *const Shader=@R"(
#include <metal_stdlib>
using namespace metal;
struct Constants { packed_float2 start,right,down; packed_int2 size; int side,face,edge; };
static uint3 pixel(int2 p,device const uchar4 *picture,constant Constants &c) {
    int2 last=int2(c.size)-1;
    if (c.edge==0 && any(p!=clamp(p,0,last))) return 0;
    p=clamp(p,0,last);
    return uint3(picture[p.y*c.size[0]+p.x].rgb);
}
kernel void crop(device const uchar4 *picture [[buffer(0)]],device packed_float3 *result [[buffer(1)]],constant Constants &c [[buffer(2)]],uint2 id [[thread_position_in_grid]]) {
    float2 at=float2(c.start)+float(id.x)*float2(c.right)+float(id.y)*float2(c.down);
    int2 p=int2(rint(at*32)),q=p>>5;
    uint2 b=uint2(p&31),a=32-b;
    uint3 sum=a.x*a.y*pixel(q,picture,c)+b.x*a.y*pixel(q+int2(1,0),picture,c)+a.x*b.y*pixel(q+int2(0,1),picture,c)+b.x*b.y*pixel(q+1,picture,c);
    result[id.y*c.side+id.x]=float3((sum+512)>>10)/(c.face?127.5f:255.f)-(c.face?1.f:0.f);
})";
struct Constants { Crop crop; int width,height,side,face,edge; };
using Shape=NSArray<NSNumber *> *;

struct Net {
    MPSGraphExecutable *run;
    id<MTLBuffer> input;
    NSArray<MPSGraphTensorData *> *from,*to;
    vector<id<MTLBuffer>> outputs;
    int side;
};
static id<MTLDevice> device;
static id<MTLCommandQueue> queue;
static id<MTLComputePipelineState> cropper;
static id<MTLBuffer> picture;
static Net nets[NetCount];

bool netStart(int choice) {
    netClose();
    if (choice || !(device=MTLCreateSystemDefaultDevice())) return false;
    MTLCompileOptions *exact=[MTLCompileOptions new];
    exact.fastMathEnabled=NO;
    id<MTLFunction> crop=[[device newLibraryWithSource:Shader options:exact error:nil] newFunctionWithName:@"crop"];
    if (crop) cropper=[device newComputePipelineStateWithFunction:crop error:nil];
    queue=[device newCommandQueue];
    return true;
}

void netClose() {
    for (auto &n:nets) n={};
    picture=nil;cropper=nil;queue=nil;device=nil;
}

static size_t count(Shape shape) {
    size_t n=1;
    for (NSNumber *k in shape) n*=k.unsignedLongValue;
    return n;
}

// Builds the graph. Every tensor keeps TFLite's shape and order.
static MPSGraphExecutable *read(const uint8_t *model,Shape __strong &input,vector<Shape> &outputs) {
    MPSGraph *g=[MPSGraph new];
    Table file{model+load<uint32_t>(model)},main=file.tables(2)[0];
    vector<Table> tensors=main.tables(0),codes=file.tables(1),data=file.tables(4);
    vector<MPSGraphTensor *> values(tensors.size());
    vector<int> source(tensors.size());
    std::iota(source.begin(),source.end(),0);
    bool ok=true;
    auto shape=[&](int t) {
        NSMutableArray *all=[NSMutableArray new];
        for (int n:tensors[t].numbers(0)) [all addObject:@(n)];
        return all;
    };
    auto integers=[&](int t) {
        const uint8_t *raw=data[tensors[t].number(2)].follow(0);
        vector<int> all(raw?load<uint32_t>(raw)/4:0);
        if (raw) memcpy(all.data(),raw+4,all.size()*4);
        return all;
    };
    auto list=[](const vector<int> &all) {
        NSMutableArray *out=[NSMutableArray new];
        for (int n:all) [out addObject:@(n)];
        return out;
    };
    auto weights=[&](int t,Shape as)->MPSGraphTensor * {
        Table from=tensors[source[t]];
        const uint8_t *raw=data[from.number(2)].follow(0);
        size_t n=count(as);
        bool small=from.byte(1)==1;
        if (!raw || from.byte(1)>1 || load<uint32_t>(raw)!=n*(small?2:4)) { ok=false;return [g constantWithScalar:0 dataType:MPSDataTypeFloat32]; }
        NSMutableData *all=[NSMutableData dataWithLength:n*4];
        float *to=static_cast<float *>(all.mutableBytes);
        for (size_t i=0;i<n;i++) to[i]=small?half(load<uint16_t>(raw+4+i*2)):load<float>(raw+4+i*4);
        return [g constantWithData:all shape:as.count?as:@[@1] dataType:MPSDataTypeFloat32];
    };
    auto value=[&](int t) {
        if (!values[t]) values[t]=weights(t,shape(t));
        return values[t];
    };
    int first=main.numbers(1)[0];
    input=shape(first);
    MPSGraphTensor *start=values[first]=[g placeholderWithShape:input dataType:MPSDataTypeFloat32 name:nil];

    for (Table op:main.tables(3)) {
        Table kind=codes[op.number(0)],options{op.follow(4)};
        int code=std::max(kind.byte(0),kind.number(3)),to=op.numbers(2)[0],fused=0;
        vector<int> in=op.numbers(1);
        if (code==6) { source[to]=in[0];continue; } // DEQUANTIZE
        MPSGraphTensor *x=value(in[0]),*out=nil;
        Shape size=shape(to);
        // Pictures are padded as TFLite does it, with the odd pixel at the end.
        auto pad=[&](int axis,int window,int stride) { return std::max(0,(size[axis].intValue-1)*stride+window-x.shape[axis].intValue); };
        switch (code) {
        case 3: case 4: { // CONV_2D, DEPTHWISE_CONV_2D
            Shape filter=shape(in[1]);
            int across=options.number(1),down=options.number(2),high=pad(1,filter[1].intValue,down),wide=pad(2,filter[2].intValue,across);
            if (code==3) {
                MPSGraphConvolution2DOpDescriptor *d=[MPSGraphConvolution2DOpDescriptor descriptorWithStrideInX:across strideInY:down dilationRateInX:1 dilationRateInY:1 groups:1
                    paddingLeft:wide/2 paddingRight:wide-wide/2 paddingTop:high/2 paddingBottom:high-high/2 paddingStyle:MPSGraphPaddingStyleExplicit
                    dataLayout:MPSGraphTensorNamedDataLayoutNHWC weightsLayout:MPSGraphTensorNamedDataLayoutHWIO];
                out=[g convolution2DWithSourceTensor:x weightsTensor:[g transposeTensor:value(in[1]) permutation:@[@1,@2,@3,@0] name:nil] descriptor:d name:nil];
            } else {
                ok&=filter[3].intValue==x.shape[3].intValue;
                MPSGraphDepthwiseConvolution2DOpDescriptor *d=[MPSGraphDepthwiseConvolution2DOpDescriptor descriptorWithStrideInX:across strideInY:down dilationRateInX:1 dilationRateInY:1
                    paddingLeft:wide/2 paddingRight:wide-wide/2 paddingTop:high/2 paddingBottom:high-high/2 paddingStyle:MPSGraphPaddingStyleExplicit
                    dataLayout:MPSGraphTensorNamedDataLayoutNHWC weightsLayout:MPSGraphTensorNamedDataLayoutHWIO];
                out=[g depthwiseConvolution2DWithSourceTensor:x weightsTensor:weights(in[1],@[filter[1],filter[2],filter[3],@1]) descriptor:d name:nil];
            }
            out=[g additionWithPrimaryTensor:out secondaryTensor:value(in[2]) name:nil];
            fused=options.byte(code==3?3:4);
            break;
        }
        case 9: { // FULLY_CONNECTED
            Shape filter=shape(in[1]);
            x=[g reshapeTensor:x withShape:@[@-1,filter[1]] name:nil];
            out=[g matrixMultiplicationWithPrimaryTensor:x secondaryTensor:[g transposeTensor:value(in[1]) dimension:0 withDimension:1 name:nil] name:nil];
            out=[g additionWithPrimaryTensor:out secondaryTensor:value(in[2]) name:nil];
            out=[g reshapeTensor:out withShape:size name:nil];
            fused=options.byte(0);
            break;
        }
        case 17: { // MAX_POOL_2D
            int across=options.number(1),down=options.number(2),w=options.number(3),h=options.number(4),high=pad(1,h,down),wide=pad(2,w,across);
            out=[g maxPooling2DWithSourceTensor:x descriptor:[MPSGraphPooling2DOpDescriptor descriptorWithKernelWidth:w kernelHeight:h strideInX:across strideInY:down dilationRateInX:1 dilationRateInY:1
                paddingLeft:wide/2 paddingRight:wide-wide/2 paddingTop:high/2 paddingBottom:high-high/2 paddingStyle:MPSGraphPaddingStyleExplicit dataLayout:MPSGraphTensorNamedDataLayoutNHWC] name:nil];
            break;
        }
        case 0: out=[g additionWithPrimaryTensor:x secondaryTensor:value(in[1]) name:nil];fused=options.byte(0);break;
        case 18: out=[g multiplicationWithPrimaryTensor:x secondaryTensor:value(in[1]) name:nil];fused=options.byte(0);break;
        case 41: out=[g subtractionWithPrimaryTensor:x secondaryTensor:value(in[1]) name:nil];fused=options.byte(0);break;
        case 42: out=[g divisionWithPrimaryTensor:x secondaryTensor:value(in[1]) name:nil];fused=options.byte(0);break;
        case 54: out=[g leakyReLUWithTensor:x alphaTensor:value(in[1]) name:nil];break;
        case 99: out=[g squareWithTensor:[g subtractionWithPrimaryTensor:x secondaryTensor:value(in[1]) name:nil] name:nil];break; // SQUARED_DIFFERENCE
        case 14: out=[g sigmoidWithTensor:x name:nil];break;
        case 19: out=[g reLUWithTensor:x name:nil];break;
        case 59: out=[g negativeWithTensor:x name:nil];break;
        case 75: out=[g squareRootWithTensor:x name:nil];break;
        case 76: out=[g reciprocalWithTensor:[g squareRootWithTensor:x name:nil] name:nil];break;
        case 40: out=[g reshapeTensor:[g meanOfTensor:x axes:list(integers(in[1])) name:nil] withShape:size name:nil];break;
        case 74: out=[g reshapeTensor:[g reductionSumWithTensor:x axes:list(integers(in[1])) name:nil] withShape:size name:nil];break;
        case 2: { // CONCATENATION
            NSMutableArray *parts=[NSMutableArray new];
            for (int i:in) [parts addObject:value(i)];
            out=[g concatTensors:parts dimension:options.number(0) name:nil];
            break;
        }
        case 34: { // PAD
            vector<int> pads=integers(in[1]),before,after;
            for (size_t i=0;i<pads.size();i+=2) before.push_back(pads[i]),after.push_back(pads[i+1]);
            out=[g padTensor:x withPaddingMode:MPSGraphPaddingModeConstant leftPadding:list(before) rightPadding:list(after) constantValue:0 name:nil];
            break;
        }
        case 45: { // STRIDED_SLICE
            vector<int> begin=integers(in[1]),steps=integers(in[3]),end;
            int dropped=options.number(4),kept=0;
            ok&=begin.size()==x.shape.count && size.count+__builtin_popcount(dropped)==begin.size();
            for (size_t i=0;ok && i<begin.size();i++) {
                if (options.number(0)>>i&1) begin[i]=0;
                ok&=steps[i]==1;
                end.push_back(begin[i]+(dropped>>i&1?1:size[kept++].intValue));
            }
            if (ok) out=[g reshapeTensor:[g sliceTensor:x starts:list(begin) ends:list(end) strides:list(steps) name:nil] withShape:size name:nil];
            break;
        }
        case 23: // RESIZE_BILINEAR
            out=[g resizeTensor:x size:@[size[1],size[2]] mode:MPSGraphResizeBilinear centerResult:YES alignCorners:NO layout:MPSGraphTensorNamedDataLayoutNHWC name:nil];
            break;
        case 39: out=[g transposeTensor:x permutation:list(integers(in[1])) name:nil];break;
        case 22: out=[g reshapeTensor:x withShape:size name:nil];break;
        }
        if (fused==1) out=[g reLUWithTensor:out name:nil];
        else if (fused==3) out=[g clampWithTensor:out minValueTensor:[g constantWithScalar:0 dataType:MPSDataTypeFloat32] maxValueTensor:[g constantWithScalar:6 dataType:MPSDataTypeFloat32] name:nil];
        else if (fused) ok=false;
        if (!ok || !out) return nil;
        values[to]=out;
    }
    NSMutableArray *results=[NSMutableArray new];
    for (int t:main.numbers(2)) {
        [results addObject:values[t]];
        outputs.push_back(shape(t));
    }
    return [g compileWithDevice:[MPSGraphDevice deviceWithMTLDevice:device]
        feeds:@{start:[[MPSGraphShapedType alloc] initWithShape:input dataType:MPSDataTypeFloat32]} targetTensors:results targetOperations:nil compilationDescriptor:nil];
}

static bool allocate(Net &n,Shape input,const vector<Shape> &outputs) {
    auto tensor=[](Shape shape,id<MTLBuffer> __strong &buffer) {
        buffer=[device newBufferWithLength:count(shape)*4 options:MTLResourceStorageModeShared];
        return [[MPSGraphTensorData alloc] initWithMTLBuffer:buffer shape:shape dataType:MPSDataTypeFloat32];
    };
    n.side=input.count==4?input[1].intValue:0;
    n.from=@[tensor(input,n.input)];
    n.outputs.resize(outputs.size());
    NSMutableArray *to=[NSMutableArray new];
    for (size_t i=0;i<outputs.size();i++) [to addObject:tensor(outputs[i],n.outputs[i])];
    n.to=to;
    return true;
}

bool netRun(const uint8_t *rgba,int width,int height,const vector<Job> &jobs) {
    static int w,h;
    @autoreleasepool {
        if (rgba) {
            size_t size=width*4ul*height;
            w=width;h=height;
            if (picture.length<size) picture=[device newBufferWithLength:size options:MTLResourceStorageModeShared];
            if (!picture) return false;
            memcpy(picture.contents,rgba,size);
        }
        MPSCommandBuffer *commands=[MPSCommandBuffer commandBufferFromCommandQueue:queue];
        for (auto &job:jobs) {
            Net &n=nets[job.net];
            if (n.side) {
                Constants c{job.crop,w,h,n.side,job.net==FaceFind,job.net!=FaceFind && job.net!=HandFind};
                id<MTLComputeCommandEncoder> pass=[commands computeCommandEncoder];
                [pass setComputePipelineState:cropper];
                [pass setBuffer:picture offset:0 atIndex:0];
                [pass setBuffer:n.input offset:0 atIndex:1];
                [pass setBytes:&c length:sizeof c atIndex:2];
                [pass dispatchThreads:MTLSizeMake(n.side,n.side,1) threadsPerThreadgroup:MTLSizeMake(8,8,1)];
                [pass endEncoding];
            }
            [n.run encodeToCommandBuffer:commands inputsArray:n.from resultsArray:n.to executionDescriptor:nil];
        }
        id<MTLCommandBuffer> last=commands.rootCommandBuffer;
        [commands commit];
        [last waitUntilCompleted];
        return last.status==MTLCommandBufferStatusCompleted;
    }
}

const float *netOutput(int net,int index) { return static_cast<const float *>(nets[net].outputs[index].contents); }
float *netInput(int net) { return static_cast<float *>(nets[net].input.contents); }

// A pattern must give the same sum as TFLite.
static bool check(int id) {
    static const double Sums[]={110397.8,105798.1,8.705823,175389.5,4402.962};
    vector<uint8_t> pattern(256*256*4);
    for (int i=0;i<256*256;i++) pattern[i*4]=i,pattern[i*4+1]=i>>8,pattern[i*4+2]=i^i>>8;
    if (id==FaceShapes) for (int i=0;i<292;i++) netInput(id)[i]=100+i*37%101;
    float step=id==FaceShapes?0:256.f/nets[id].side;
    if (!netRun(pattern.data(),256,256,{{id,{0,0,step,0,0,step}}})) return false;
    double sum=0;
    for (size_t i=0;i<nets[id].outputs[0].length/4;i++) sum+=netOutput(id,0)[i];
    if (getenv("NETDBG")) fprintf(stderr,"net %d sum %.4f want %.4f\n",id,sum,Sums[id]);
    return std::fabs(sum/Sums[id]-1)<1e-3;
}

bool netOpen(int id,const uint8_t *model) {
    @autoreleasepool {
        Shape input;
        vector<Shape> outputs;
        Net n{};
        if (!cropper || !queue || !(n.run=read(model,input,outputs)) || !allocate(n,input,outputs)) return false;
        nets[id]=n;
        if (id==HandMesh) {
            allocate(n,input,outputs);
            nets[HandMesh2]=n;
        }
        return check(id);
    }
}
