' Take DJ Over - starts the app with no console window and opens the browser.
' Close the browser tab and it shuts itself down.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = here

' Windows draws a .vbs with the plain script icon, so the shortcut beside it
' carries the app's favicon. A folder copied to another PC rewrites its own.
If fso.FileExists(here & "\favicon.ico") Then
  Set lnk = sh.CreateShortcut(here & "\Take DJ Over.lnk")
  lnk.TargetPath = sh.ExpandEnvironmentStrings("%WINDIR%") & "\System32\wscript.exe"
  lnk.Arguments = """" & here & "\Take DJ Over.vbs"""
  lnk.WorkingDirectory = here
  lnk.IconLocation = here & "\favicon.ico,0"
  lnk.Description = "Take DJ Over"
  lnk.WindowStyle = 7
  lnk.Save
End If
node = here & "\runtime\node.exe"
If Not fso.FileExists(node) Then node = "node.exe"
sh.Run """" & node & """ """ & here & "\launch.mjs""", 0, False
