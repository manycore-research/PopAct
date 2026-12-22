!include LogicLib.nsh
!include Win\COM.nsh
!include Win\Propkey.nsh

; The desktop, Start menu and keep-shortcuts choices still belong to electron-builder.
; Work on the link it already created so its target, arguments and description survive.
!macro StudioSetShortcutId link appId
  System::Store S
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IPersistFile} r0 ""
  ${If} $0 P<> 0
    ${IPersistFile::Load} $0 '("${link}",2).r1' ; STGM_READWRITE
    ${If} $1 = 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPropertyStore}",.r1)'
      ${If} $1 P<> 0
        System::Call '*${SYSSTRUCT_PROPERTYKEY}(${PKEY_AppUserModel_ID})p.r2'
        ; SetValue borrows the string for this call. All three buffers belong to System.
        System::Call '*(&w${NSIS_MAX_STRLEN} "${appId}")p.r3'
        ; The Unicode installer is a 32-bit process. The union starts at byte 8.
        System::Call '*(&i2 ${VT_LPWSTR},&i6 0,p r3,&i4 0)p.r4'
        ${If} $2 P<> 0
        ${AndIf} $3 P<> 0
        ${AndIf} $4 P<> 0
          ${IPropertyStore::SetValue} $1 '(r2,r4).r5'
          ${If} $5 = 0
            ${IPropertyStore::Commit} $1 '.r5'
            ${If} $5 = 0
              ${IPersistFile::Save} $0 '("${link}",1)'
            ${EndIf}
          ${EndIf}
        ${EndIf}
        System::Free $4
        System::Free $3
        System::Free $2
        ${IUnknown::Release} $1 ""
      ${EndIf}
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  System::Store L
!macroend

!macro StudioUnpinShortcut link
  System::Store S
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_StartMenuPin} ${IID_IStartMenuPinnedList} r0 ""
  ${If} $0 P<> 0
    System::Call 'shell32::SHCreateItemFromParsingName(w "${link}",p0,g "${IID_IShellItem}",*p.r1)i.r2'
    ${If} $2 = 0
      ${IStartMenuPinnedList::RemoveFromList} $0 '(r1)'
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  System::Store L
!macroend

; The NSIS 3.0.4.1 COM headers predate these Windows SDK interface declarations.
!define StudioCLSID_ApplicationDestinations {86c14003-4d6b-4ef3-a7b4-0506663b2e68}
!define StudioIID_IApplicationDestinations {12337D35-94C6-48A0-BCE7-6A9C69D4D600}
${NSISCOMIFACEDECL}IApplicationDestinations SetAppID 3 (w)i
${NSISCOMIFACEDECL}IApplicationDestinations RemoveAllDestinations 5 ()i
!define StudioCLSID_DestinationList {77f10cf0-3db5-4966-b520-b7c54fd35ed6}
!define StudioIID_ICustomDestinationList {6332debf-87b5-4670-90c0-5e57b408a49e}
${NSISCOMIFACEDECL}ICustomDestinationList DeleteList 10 (w)i

!macro StudioRemoveJumpLists appId
  System::Store S
  !insertmacro ComHlpr_CreateInProcInstance ${StudioCLSID_ApplicationDestinations} ${StudioIID_IApplicationDestinations} r0 ""
  ${If} $0 P<> 0
    ${IApplicationDestinations::SetAppID} $0 '("${appId}").r1'
    ${If} $1 = 0
      ${IApplicationDestinations::RemoveAllDestinations} $0 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  !insertmacro ComHlpr_CreateInProcInstance ${StudioCLSID_DestinationList} ${StudioIID_ICustomDestinationList} r0 ""
  ${If} $0 P<> 0
    ${ICustomDestinationList::DeleteList} $0 '("${appId}")'
    ${IUnknown::Release} $0 ""
  ${EndIf}
  System::Store L
!macroend
