Set objShell = CreateObject("WScript.Shell")
Set objFSO = CreateObject("Scripting.FileSystemObject")
strDir = objFSO.GetParentFolderName(WScript.ScriptFullName)
objShell.CurrentDirectory = strDir
strElectron = strDir & "\node_modules\electron\dist\electron.exe"
If objFSO.FileExists(strElectron) Then
    objShell.Run """" & strElectron & """ .", 0, False
Else
    objShell.Run "cmd /c npm start", 0, False
End If
