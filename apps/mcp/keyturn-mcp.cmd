@echo off
rem Launcher for MCP clients (e.g. the Claude desktop app): runs the Keyturn MCP server from this folder.
cd /d "%~dp0"
node --import tsx src/index.ts
