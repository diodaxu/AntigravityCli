Set objShell = CreateObject("WScript.Shell")
Set objFSO = CreateObject("Scripting.FileSystemObject")
strDir = objFSO.GetParentFolderName(WScript.ScriptFullName)
objShell.CurrentDirectory = strDir
strElectron = strDir & "\node_modules\electron\dist\electron.exe"
strMarked = strDir & "\node_modules\marked\package.json"
strHljs = strDir & "\node_modules\highlight.js\package.json"
If objFSO.FileExists(strElectron) And objFSO.FileExists(strMarked) And objFSO.FileExists(strHljs) Then
    objShell.Run """" & strElectron & """ .", 0, False
Else
    objShell.Run """" & strDir & "\start.bat""", 1, False
End If
