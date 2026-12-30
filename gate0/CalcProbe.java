import com.sun.star.beans.PropertyState;
import com.sun.star.beans.PropertyValue;
import com.sun.star.beans.XPropertySet;
import com.sun.star.bridge.UnoUrlResolver;
import com.sun.star.comp.helper.Bootstrap;
import com.sun.star.document.MacroExecMode;
import com.sun.star.document.UpdateDocMode;
import com.sun.star.frame.Desktop;
import com.sun.star.frame.XDesktop2;
import com.sun.star.lang.XComponent;
import com.sun.star.sheet.XCalculatable;
import com.sun.star.sheet.XExternalDocLink;
import com.sun.star.sheet.XExternalDocLinks;
import com.sun.star.sheet.XExternalSheetCache;
import com.sun.star.sheet.XSpreadsheet;
import com.sun.star.sheet.XSpreadsheetDocument;
import com.sun.star.table.XCell;
import com.sun.star.text.XText;
import com.sun.star.uno.UnoRuntime;
import com.sun.star.uno.XComponentContext;
import java.nio.file.Path;

/** Read the single synthetic formula via a private local UNO pipe. */
public final class CalcProbe {
    private static PropertyValue option(String name, Object value) {
        return new PropertyValue(name, -1, value, PropertyState.DIRECT_VALUE);
    }

    private static <T> T as(Class<T> type, Object target) {
        return java.util.Objects.requireNonNull(UnoRuntime.queryInterface(type, target), type.getName());
    }

    private static XDesktop2 connect(String pipe) throws Exception {
        var resolver = UnoUrlResolver.create(Bootstrap.createInitialComponentContext(
                (java.util.Map<String, Object>) null));
        String url = "uno:pipe,name=" + pipe + ";urp;StarOffice.ComponentContext";
        for (int count = 0; count < 100; count++) {
            try {
                return Desktop.create(as(XComponentContext.class, resolver.resolve(url)));
            } catch (com.sun.star.connection.NoConnectException pending) {
                Thread.sleep(100);
            }
        }
        throw new IllegalStateException("Calc pipe unavailable");
    }

    private static void observe(XComponent doc, boolean refresh) throws Exception {
        var sheets = as(XSpreadsheetDocument.class, doc).getSheets();
        var sheet = as(XSpreadsheet.class, sheets.getByName("Sheet1"));
        if (refresh) {
            as(XCalculatable.class, doc).calculateAll();
        }
        XCell cell = sheet.getCellByPosition(0, 0);
        var links = as(XExternalDocLinks.class,
                as(XPropertySet.class, doc).getPropertyValue("ExternalDocLinks"));
        if (links.getCount() != 1) throw new IllegalStateException("Unexpected link count");
        var link = as(XExternalDocLink.class, links.getByIndex(0));
        var cache = as(XExternalSheetCache.class, link.getByName("Sheet1"));
        System.out.print(cache.getCellValue(0, 0) + "\t");
        System.out.println(cell.getType().getValue() + "\t" + cell.getError() + "\t"
                + cell.getValue() + "\t" + as(XText.class, cell).getString() + "\t" + cell.getFormula());
    }

    public static void main(String[] args) throws Exception {
        XDesktop2 desktop = connect(args[0]);
        boolean refresh = args[1].equals("refresh");
        try {
            PropertyValue[] options = {
                option("Hidden", true), option("ReadOnly", true),
                option("MacroExecutionMode", MacroExecMode.NEVER_EXECUTE),
                option("UpdateDocMode", refresh ? UpdateDocMode.FULL_UPDATE : UpdateDocMode.NO_UPDATE)
            };
            XComponent doc = desktop.loadComponentFromURL(
                    Path.of("Report.xlsx").toUri().toString(), "_blank", 0, options);
            try {
                observe(doc, refresh);
            } finally {
                doc.dispose();
            }
        } finally {
            desktop.terminate();
        }
    }
}
