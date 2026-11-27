// SPDX-License-Identifier: AGPL-3.0-only
// Moko's process adapter for the unmodified Terracotta 0.4.2 EasyTier engine.
// Keep all room, port and security arguments; allow EasyTier's normal relay fallback.
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <string>
#include <vector>

static std::wstring quote(const std::wstring& input) {
    std::wstring result = L"\"";
    size_t slashes = 0;
    for (wchar_t ch : input) {
        if (ch == L'\\') { ++slashes; continue; }
        result.append(slashes * (ch == L'"' ? 2 : 1), L'\\');
        slashes = 0;
        if (ch == L'"') result += L'\\';
        result += ch;
    }
    result.append(slashes * 2, L'\\');
    return result + L'"';
}

int wmain(int argc, wchar_t** argv) {
    std::vector<wchar_t> module(32768);
    const DWORD length = GetModuleFileNameW(nullptr, module.data(), static_cast<DWORD>(module.size()));
    if (!length || length >= module.size()) return 110;
    const std::wstring location(module.data(), length);
    const std::wstring engine = location.substr(0, location.find_last_of(L"\\/")) + L"\\easytier-core.original.exe";
    wchar_t mode[4] = {};
    const bool relay = GetEnvironmentVariableW(L"MOKO_ALLOW_ROOM_RELAY", mode, 4) == 1 && mode[0] == L'1';
    std::wstring command = quote(engine);
    for (int i = 1; i < argc; ++i) {
        std::wstring arg(argv[i]);
        if (relay && (arg == L"--p2p-only" || arg.rfind(L"--p2p-only=", 0) == 0)) continue;
        command += L" " + quote(arg);
    }
    if (relay) command += L" --p2p-only=false";
    STARTUPINFOW start = {};
    start.cb = sizeof(start);
    start.dwFlags = STARTF_USESTDHANDLES;
    start.hStdInput = GetStdHandle(STD_INPUT_HANDLE);
    start.hStdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
    start.hStdError = GetStdHandle(STD_ERROR_HANDLE);
    // Killing Terracotta's direct child must also stop the real engine.
    HANDLE job = CreateJobObjectW(nullptr, nullptr);
    if (!job) return 111;
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof(limits))) {
        CloseHandle(job); return 112;
    }
    PROCESS_INFORMATION child = {};
    if (!CreateProcessW(engine.c_str(), command.data(), nullptr, nullptr, TRUE,
                        CREATE_NO_WINDOW | CREATE_SUSPENDED, nullptr, nullptr, &start, &child)) {
        CloseHandle(job); return 113;
    }
    if (!AssignProcessToJobObject(job, child.hProcess)) {
        TerminateProcess(child.hProcess, 114);
        CloseHandle(child.hThread); CloseHandle(child.hProcess); CloseHandle(job); return 114;
    }
    ResumeThread(child.hThread);
    CloseHandle(child.hThread);
    WaitForSingleObject(child.hProcess, INFINITE);
    DWORD status = 115;
    GetExitCodeProcess(child.hProcess, &status);
    CloseHandle(child.hProcess);
    CloseHandle(job);
    return static_cast<int>(status);
}
