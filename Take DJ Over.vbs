' Take DJ Over - starts the app with no console window and opens the browser.
' Close the browser tab and it shuts itself down.
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh  = CreateObject("WScript.Shell")
here = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = here
node = here & "\runtime\node.exe"
If Not fso.FileExists(node) Then node = "node.exe"
sh.Run """" & node & """ """ & here & "\launch.mjs""", 0, False
