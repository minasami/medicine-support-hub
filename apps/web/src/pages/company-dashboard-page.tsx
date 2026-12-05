import NotOpenYet from "@/components/not-open-yet";
export default function CompanyDashboardPage() {
  return (
    <NotOpenYet
      titleEn="The company dashboard is not open yet"
      titleAr="لوحة الشركة غير متاحة بعد"
      bodyEn="Once a company's representative is verified, this is where its product records, documents and updates will be managed. Verification requests are still received; the dashboard behind them is what is being built."
      bodyAr="بعد توثيق ممثل الشركة، ستُدار من هنا سجلات المنتجات والوثائق والتحديثات. طلبات التوثيق تُستلم بالفعل؛ ولوحة التحكم خلفها هي ما يجري بناؤه."
      backHref="/companies"
      backEn="Back to the company directory"
      backAr="العودة إلى دليل الشركات"
    />
  );
}
