#define CL_TARGET_OPENCL_VERSION 120
#include <CL/cl.h>
#include <algorithm>
#include <chrono>
#include <cstdlib>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <vector>
#include "fugas.cl"

void check(cl_int result) {
    if (result != CL_SUCCESS) throw std::runtime_error("Erro OpenCL " + std::to_string(result));
}

template<class Run>
double median_us(Run run, const std::vector<cl_uchar>& answers, int n) {
    std::vector<cl_uchar> out(n);
    std::vector<double> times;
    for (int round = 0; round < 24; round++) {
        const auto start = std::chrono::steady_clock::now();
        run(out.data());
        const auto elapsed = std::chrono::steady_clock::now() - start;
        if (!std::equal(out.begin(), out.end(), answers.begin()))
            throw std::runtime_error("Contagem de fugas diverge do motor do jogo");
        if (round >= 3) times.push_back(std::chrono::duration<double, std::micro>(elapsed).count());
    }
    std::sort(times.begin(), times.end());
    return times[times.size() / 2];
}

int main() try {
    std::vector<cl_uchar> positions, answers;
    for (int v, i = 0; std::cin >> v; i++) {
        if (i % 13 == 12) answers.push_back(v);
        else positions.push_back(v);
    }
    if (answers.empty() || positions.size() != answers.size() * 12)
        throw std::runtime_error("Amostra inválida");
    cl_platform_id platform;
    cl_device_id device;
    check(clGetPlatformIDs(1, &platform, nullptr));
    check(clGetDeviceIDs(platform, CL_DEVICE_TYPE_GPU, 1, &device, nullptr));
    char name[256];
    check(clGetDeviceInfo(device, CL_DEVICE_NAME, sizeof(name), name, nullptr));
    std::cout << "GPU OpenCL " << name << "\n";
    cl_int err;
    auto context = clCreateContext(nullptr, 1, &device, nullptr, nullptr, &err);
    check(err);
    auto queue = clCreateCommandQueue(context, device, 0, &err);
    check(err);
    std::ifstream source("fugas.cl");
    const std::string text((std::istreambuf_iterator<char>(source)), {});
    const char *ptr = text.c_str();
    auto program = clCreateProgramWithSource(context, 1, &ptr, nullptr, &err);
    check(err);
    err = clBuildProgram(program, 1, &device, "-cl-std=CL1.2", nullptr, nullptr);
    if (err != CL_SUCCESS) {
        char log[8192] = {};
        clGetProgramBuildInfo(program, device, CL_PROGRAM_BUILD_LOG, sizeof(log), log, nullptr);
        std::cerr << log;
        check(err);
    }
    auto kernel = clCreateKernel(program, "count_moves", &err);
    check(err);
    auto in = clCreateBuffer(context, CL_MEM_READ_ONLY, positions.size(), nullptr, &err);
    check(err);
    auto out = clCreateBuffer(context, CL_MEM_WRITE_ONLY, answers.size(), nullptr, &err);
    check(err);
    check(clSetKernelArg(kernel, 0, sizeof(in), &in));
    check(clSetKernelArg(kernel, 1, sizeof(out), &out));
    std::cout << "posições\tcpu_us\tgpu_us\n";
    for (int n : {1, 16, 128, 1024, 16384}) {
        if (n > int(answers.size())) break;
        const auto cpu = median_us([&](cl_uchar *result) {
            for (int i = 0; i < n; i++) {
                int count = 0;
                for (int j = 0; j < 81; j++) count += escape(positions.data() + i*12, j);
                result[i] = count;
            }
        }, answers, n);
        const size_t local = 64, global = n * local;
        const auto gpu = median_us([&](cl_uchar *result) {
            check(clEnqueueWriteBuffer(queue, in, CL_FALSE, 0, n*12, positions.data(), 0, nullptr, nullptr));
            check(clEnqueueNDRangeKernel(queue, kernel, 1, nullptr, &global, &local, 0, nullptr, nullptr));
            check(clEnqueueReadBuffer(queue, out, CL_TRUE, 0, n, result, 0, nullptr, nullptr));
        }, answers, n);
        std::cout << n << "\t" << cpu << "\t" << gpu << "\n";
    }
    clReleaseMemObject(in);
    clReleaseMemObject(out);
    clReleaseKernel(kernel);
    clReleaseProgram(program);
    clReleaseCommandQueue(queue);
    clReleaseContext(context);
} catch (const std::exception& e) {
    std::cerr << e.what() << "\n";
    return 1;
}
