// Layout derived from "template Rekapan BKM.ods" with Shift and custom Operation/Material columns.
// Keep report values separate from presentation; never populate template example values.
import ExcelJS from 'exceljs'
export const BKM_NAVY='FF002060'
export const BKM_GREY='FFD9D9D9'
const WHITE='FFFFFFFF',BLACK='FF000000'
export const BKM_COLUMN_CM=[1.693333,1.710972,0.423333,2.345972,2.663472,3.192639,2.081389,2.257778,1.569861,1.075972,2.240139,2.099028,1.781528,1.340556,2.751667,2.345972,1.55,2.65]
const opCols=[2,3,5,7,8,9,10,11,12,13,14,15,16,17,18]
const matCols=[2,3,5,7,10,11,12,13,14,17]
const border=color=>({top:{style:'thin',color:{argb:color}},left:{style:'thin',color:{argb:color}},bottom:{style:'thin',color:{argb:color}},right:{style:'thin',color:{argb:color}}})
const fill=argb=>({type:'pattern',pattern:'solid',fgColor:{argb}})
const numberFmt=value=>Number.isInteger(value)?'#,##0':'#,##0.00##'
const wrapLines=(value,widthsCm,start,end)=>{
 if(typeof value!=='string')return 1
 const cm=widthsCm.slice(start-1,end).reduce((sum,width)=>sum+width,0)
 const capacity=Math.max(1,Math.floor((cm*96/2.54-8)/7.25))
 return value.split(/\r?\n/).reduce((count,line)=>count+Math.max(1,Math.ceil(line.length/capacity)),0)
}
const excelPaperCode=paper=>paper==='letter'?1:paper==='f4'?14:9
export function buildBkmWorkbook({number='',company='',division='',date='',sheetTitle='REKAP BUKU KERJA MANDOR',operations=[],operationColumns=[],materials=[],materialColumns=[],totals=[],exactRowCounts=false,pdfLayout=null}){
 const wb=new ExcelJS.Workbook()
 const marginInches=pdfLayout?.marginMm?Number((Number(pdfLayout.marginMm)/25.4).toFixed(4)):0.3937
 const orientation=pdfLayout?.orientation==='portrait'?'portrait':'landscape'
 const paperSize=excelPaperCode(pdfLayout?.paperSize)
 const singlePageFit=operations.length<=10&&materials.length<=10&&!operationColumns.length&&!materialColumns.length
 const ws=wb.addWorksheet('Rekap BKM',{
  views:[{showGridLines:false}],
  pageSetup:{
   paperSize,
   orientation,
   fitToPage:true,
   fitToWidth:1,
   fitToHeight:singlePageFit?1:0,
   horizontalCentered:true,
   margins:{left:Math.max(0.2,marginInches),right:Math.max(0.2,marginInches),top:0.314961,bottom:0.314961,header:0,footer:0},
  },
 })
 const minimum=exactRowCounts?0:10
 const opCount=Math.max(minimum,operations.length),matCount=Math.max(minimum,materials.length)
 const extraColsCount=Math.max(operationColumns.length,materialColumns.length)
 const opLastCol=18+operationColumns.length
 const matLastCol=18+materialColumns.length
 const lastCol=Math.max(opLastCol,matLastCol)
 const totalRow=12+opCount,matTitle=totalRow+2,matHeader=matTitle+2,matStart=matHeader+1
 const sign=matStart+matCount+1,lastRow=sign+5
 const width=cm=>(cm*96/2.54-5)/7
 const fullCm=[...BKM_COLUMN_CM,...Array.from({length:extraColsCount},()=>3.9)]
 BKM_COLUMN_CM.forEach((cm,i)=>{ws.getColumn(i+1).width=Math.max(1,width(cm))})
 for(let i=0;i<extraColsCount;i++){ws.getColumn(19+i).width=18}
 ws.pageSetup.printArea='B1:'+ws.getCell(lastRow,lastCol).address

 function styleCell(cell,value,style={}){
  if(value!==undefined)cell.value=value==null?'':value
  cell.font={name:'Aptos Narrow',size:11,color:{argb:BLACK},...style.font}
  cell.alignment={vertical:'middle',horizontal:style.horizontal||'left',
   ...(style.fitText?{wrapText:false,shrinkToFit:true}:{wrapText:true})}
  if(style.background)cell.fill=fill(style.background)
  if(style.border)cell.border=border(style.border)
  if(style.numFmt)cell.numFmt=style.numFmt
  return cell
 }
 function cell(r,c,value='',style={}){
  return styleCell(ws.getCell(r,c),value,style)
 }
 const merge=(r,c,er,ec,value,style={})=>{
  for(let rr=r;rr<=er;rr++){
   for(let cc=c;cc<=ec;cc++){
    styleCell(ws.getCell(rr,cc),rr===r&&cc===c?value:undefined,style)
   }
  }
  if(r!==er||c!==ec)ws.mergeCells(r,c,er,ec)
  return ws.getCell(r,c)
 }
 const head={background:BKM_NAVY,border:WHITE,font:{bold:true,color:{argb:WHITE}},horizontal:'center'}
 const body={border:BLACK,horizontal:'center'}
 const signStyle={...body}
 const title={font:{bold:true,size:14},horizontal:'center'}
 const plain={font:{bold:true}}

 for(let r=1;r<=lastRow;r++)ws.getRow(r).height=15
 ws.getRow(1).height=24
 merge(1,2,1,lastCol,(sheetTitle||'REKAP BUKU KERJA MANDOR').trim()||'REKAP BUKU KERJA MANDOR',title)
 for(const [i,[label,value]] of [['No',number],['PT',company],['Divisi',division],['Tanggal',date]].entries()){
  const r=i+2;ws.getRow(r).height=21;cell(r,2,label,plain);cell(r,3,':',{...plain,horizontal:'center'});merge(r,4,r,10,value,{horizontal:'left'})
 }
 ws.getRow(6).height=8
 ws.getRow(7).height=20
 merge(7,2,7,opLastCol,'Operation',head)
 ws.getRow(8).height=3

 const maxExtraOpLines=Math.max(1,...operationColumns.map(c=>Math.max(1,Math.ceil(String(c).length/14))))
 ws.getRow(9).height=18
 ws.getRow(10).height=18
 ws.getRow(11).height=Math.max(20,maxExtraOpLines*15)

 merge(9,2,11,2,'No',head)
 merge(9,3,9,6,'Pekerjaan',head);merge(9,7,9,8,'Field',head);merge(9,9,9,14,'Target Kerja',head)
 merge(9,15,11,15,'No WO',head);merge(9,16,11,16,'No BKM',head);merge(9,17,11,17,'Shift',head);merge(9,18,11,18,'Keterangan',head)
 for(const [c,end,label] of [[3,4,'Opr Code'],[5,6,'Desc'],[7,7,'Paddock / Block'],[8,8,'Luas Area'],[9,9,'Jml HK'],[10,10,'UoM'],[11,11,'Luas WO']])merge(10,c,11,end,label,head)
 merge(10,12,10,14,'Actual',head)
 for(const [i,v] of ['HI','SHI','%'].entries())cell(11,12+i,v,head)
 operationColumns.forEach((colName,idx)=>merge(9,19+idx,11,19+idx,colName,head))

 const opColStarts=[...opCols,...operationColumns.map((_,idx)=>19+idx)]
 for(let i=0;i<opCount;i++){
  const r=12+i,row=operations[i]||[i+1]
  ws.getRow(r).height=18
  for(let j=0;j<opColStarts.length;j++){
   const c=opColStarts[j],end=j===1||j===2?c+1:c
   const v=j===0?i+1:row[j]??''
   const isExtra=j>=opCols.length
   const style={
    ...body,
    fitText:[1,3,6,11,12].includes(j),
    horizontal:isExtra||[2,3,14].includes(j)?'left':([4,5,7,8,9,10].includes(j)?'right':'center'),
    ...(j===0?{background:BKM_GREY}:{}),
    ...([4,5,7,8,9].includes(j)?{numFmt:numberFmt(v)}:j===10?{numFmt:'0.00%'}:{}),
   }
   merge(r,c,r,end,v,style)
  }
  const extraLines=operationColumns.map((_,idx)=>wrapLines(row[opCols.length+idx],fullCm,19+idx,19+idx))
  const lines=Math.max(wrapLines(row[2],fullCm,5,6),wrapLines(row[14],fullCm,18,18),...extraLines)
  ws.getRow(r).height=Math.max(18,Math.min(409,lines*15+3))
 }
 ws.getRow(totalRow).height=18
 merge(totalRow,2,totalRow,8,'Total',{...body,font:{bold:true}})
 for(let c=9;c<=opLastCol;c++)cell(totalRow,c,'',body)
 for(const [j,c] of [[5,9],[6,10],[7,11],[8,12],[9,13]])cell(totalRow,c,totals[j]??'',{...body,font:{bold:true},horizontal:c===10?'center':'right',...(c!==10&&typeof totals[j]==='number'?{numFmt:numberFmt(totals[j])}:{})})

 ws.getRow(matTitle).height=20
 merge(matTitle,2,matTitle,matLastCol,'Material',head)
 ws.getRow(matTitle+1).height=3
 const maxExtraMatLines=Math.max(1,...materialColumns.map(c=>Math.max(1,Math.ceil(String(c).length/14))))
 ws.getRow(matHeader).height=Math.max(44,maxExtraMatLines*16+14)
 const headers=['No','Block/Paddock','No Material','Nama Material','UoM','Qty HI','Qty SHI','No WO','No BKM','Keterangan',...materialColumns]
 const cols=[...matCols,...materialColumns.map((_,i)=>19+i)]
 const ends=[2,4,6,9,10,11,12,13,16,18,...materialColumns.map((_,i)=>19+i)]
 headers.forEach((v,j)=>merge(matHeader,cols[j],matHeader,ends[j],v,head))
 for(let i=0;i<matCount;i++){
  const r=matStart+i,row=materials[i]||[i+1]
  ws.getRow(r).height=17
  headers.forEach((_,j)=>merge(r,cols[j],r,ends[j],j===0?i+1:row[j]??'',{...body,fitText:[1,2,4,7,8].includes(j),horizontal:[1,2,3,9].includes(j)||j>=10?'left':[5,6].includes(j)?'right':'center',...([5,6].includes(j)?{numFmt:numberFmt(row[j])}:{})}))
  const lines=Math.max(...row.map((v,j)=>typeof v==='string'?Math.ceil(v.length/([3,9].includes(j)?35:20)):1))
  ws.getRow(r).height=Math.max(17,Math.min(180,lines*14))
 }
 ws.getRow(sign).height=18
 const s1a=Math.max(2,lastCol-6),s1b=s1a+2
 const s2a=s1b+1,s2b=s2a+1
 const s3a=s2b+1,s3b=lastCol
 for(const [a,b,heading,role] of [[s1a,s1b,'Disetujui Oleh','General Manager'],[s2a,s2b,'Diverifikasi oleh,','Manager'],[s3a,s3b,'Dibuat oleh,','Asisten']]){
  merge(sign,a,sign,b,heading,signStyle)
  merge(sign+1,a,sign+4,b,'',signStyle)
  merge(sign+5,a,sign+5,b,role,signStyle)
 }
 return wb
}
