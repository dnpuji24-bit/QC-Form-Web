import type { HoldInterval, QcRecord } from './types'

function hydrateHoldPreview(hold:HoldInterval):HoldInterval{
  if(hold.photoBase64)return hold
  if(hold.photoPreviewBase64)return{...hold,photoBase64:hold.photoPreviewBase64}
  return hold
}

export function hydrateReportPhotoPreviews(record:QcRecord):QcRecord{
  const next:QcRecord={...record}
  if(!next.photoBase64&&next.photoPreviewBase64)next.photoBase64=next.photoPreviewBase64
  if(Array.isArray(next.holdIntervals))next.holdIntervals=next.holdIntervals.map(hydrateHoldPreview)
  return next
}
