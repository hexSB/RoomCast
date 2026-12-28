// Runs MediaPipe's TensorFlow Lite models on the graphics card with DirectML, which is part of Windows.
#pragma once
#include <cstdint>
#include <vector>

enum { FaceFind,FaceMesh,FaceShapes,HandFind,HandMesh,HandMesh2,NetCount };

// Picture position of a crop's pixel (column,row): start + column*right + row*down.
struct Crop { float x,y,rightX,rightY,downX,downY; };
struct Job { int net; Crop crop; };

// Starts the first, second... graphics card, the most economical one first. False means there are no more.
bool netStart(int choice);
// Fails when the card cannot run the model, or not correctly or fast enough.
bool netOpen(int net,const uint8_t *model);
// Runs the jobs together and waits. A null picture means the one from the last call.
bool netRun(const uint8_t *rgba,int width,int height,const std::vector<Job> &jobs);
const float *netOutput(int net,int index);
float *netInput(int net); // Only FaceShapes takes numbers instead of a crop.
void netClose();
