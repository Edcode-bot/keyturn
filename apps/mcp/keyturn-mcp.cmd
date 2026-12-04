@echo off
rem Launcher for any MCP-capable AI app: runs the Keyturn MCP server from this folder.
cd /d "%~dp0"
node --import tsx src/index.ts
