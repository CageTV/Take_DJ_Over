' Take DJ Over - starts the app with no console window and opens the browser.
' Close the browser tab and it shuts itself down.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = here

' Shortcuts with the app's icon. Windows draws a .vbs with the plain script
' icon, so the app is started from a shortcut that carries favicon.ico:
'  - "Take DJ Over.lnk" beside this script, rewritten on every start so it
'    always points at wherever this folder now lives (unzipped, moved, or run
'    from \\SPARK).
'  - "Take DJ Over" on the Desktop, made the first time the app is started on
'    this PC, and re-pointed here whenever it exists and points elsewhere. If
'    you delete it, it stays deleted.
' The icon is copied to %LOCALAPPDATA%\TakeDJOver first: Explorer often shows a
' blank icon for an .ico that lives on a network share.
Dim wscriptExe, args, icon
On Error Resume Next
icon = here & "\favicon.ico"
If fso.FileExists(icon) Then
  dataDir = sh.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\TakeDJOver"
  If Not fso.FolderExists(dataDir) Then fso.CreateFolder dataDir
  If fso.FolderExists(dataDir) Then
    fso.CopyFile icon, dataDir & "\favicon.ico", True
    If fso.FileExists(dataDir & "\favicon.ico") Then icon = dataDir & "\favicon.ico"
  End If

  wscriptExe = sh.ExpandEnvironmentStrings("%WINDIR%") & "\System32\wscript.exe"
  args = """" & here & "\Take DJ Over.vbs"""

  MakeLink here & "\Take DJ Over.lnk"

  desk = sh.SpecialFolders("Desktop")
  deskLnk = desk & "\Take DJ Over.lnk"
  marker = dataDir & "\desktop-shortcut-made.txt"
  If fso.FileExists(deskLnk) Then
    Set cur = sh.CreateShortcut(deskLnk)
    If LCase(cur.Arguments) <> LCase(args) Or LCase(cur.IconLocation) <> LCase(icon & ",0") Then MakeLink deskLnk
  ElseIf Not fso.FileExists(marker) Then
    MakeLink deskLnk
    Set mk = fso.CreateTextFile(marker, True)
    mk.WriteLine "Desktop shortcut created " & Now & " for " & here
    mk.Close
  End If
End If
On Error GoTo 0

node = here & "\runtime\node.exe"
If Not fso.FileExists(node) Then node = "node.exe"
sh.Run """" & node & """ """ & here & "\launch.mjs""", 0, False

Sub MakeLink(path)
  Set lnk = sh.CreateShortcut(path)
  lnk.TargetPath = wscriptExe
  lnk.Arguments = args
  lnk.WorkingDirectory = here
  lnk.IconLocation = icon & ",0"
  lnk.Description = "Take DJ Over"
  lnk.WindowStyle = 7
  lnk.Save
End Sub
