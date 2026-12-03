export type CorrectionPaddock={
 workId:string
 pid:string
 dailyPlanId:string
 areaHa:string
 materials:{sourceId:string;index:number;name:string;unit:string;quantity:string}[]
}
export type HistoricalForm={note:string;area:string;fillings:{jumlah:string;hasilKerja:string;jenisPupuk:string}[];paddocks?:CorrectionPaddock[]}
export function historicalFormChanges(formType:'spray'|'fertilizer',before:HistoricalForm,after:HistoricalForm):Record<string,unknown>
