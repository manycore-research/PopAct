// Reference camera template rules use horizontal FOV and projected subject area.
export const lenses = [[20, 'camera.telephoto'], [32, 'camera.mediumTelephoto'], [50, 'camera.standard'], [85, 'camera.wideAngle'], [110, 'camera.ultraWide']] as const;
export const scales = [[0.025, 'camera.extremeLongShot'], [0.06, 'camera.longShot'], [0.18, 'camera.mediumShot'], [0.24, 'camera.mediumCloseUp'], [0.30, 'camera.closeUp'], [0.4, 'camera.extremeCloseUp']] as const;
export const compositions = [[1 / 3, 'camera.leftThird'], [0.5, 'camera.centered'], [2 / 3, 'camera.rightThird']] as const;
