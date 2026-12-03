export function assertNativePortalConfig(native,operational,firestoreOnly,master,registration){
 if(native&&![operational,firestoreOnly,master,registration].every(Boolean))throw Error('NATIVE_PORTAL_CONFIG_INCOMPLETE')
}
