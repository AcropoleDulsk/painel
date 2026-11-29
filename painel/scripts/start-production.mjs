// Setting NODE_ENV inside Node keeps `npm start` portable across cmd.exe, PowerShell and POSIX shells.
process.env.NODE_ENV = "production";
await import("../server.mjs");
