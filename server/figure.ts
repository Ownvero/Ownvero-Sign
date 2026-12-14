import {
  PDFHexString,
  PDFName,
  PDFOperator,
  PDFOperatorNames,
  type PDFImage,
  type PDFPage,
  type PDFPageDrawImageOptions,
  endMarkedContent,
} from "pdf-lib";

// Hex encoding keeps arbitrary descriptions out of the PDF operator syntax.
// A second, visible text representation is appended for readers without tag support.
export function drawFigure(
  page: PDFPage,
  image: PDFImage,
  options: PDFPageDrawImageOptions,
  description?: string,
) {
  if (description) {
    const properties = page.doc.context.obj({
      Alt: PDFHexString.fromText(description),
    });
    page.pushOperators(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
        PDFName.of("Figure"),
        properties.toString(),
      ]),
    );
  }
  page.drawImage(image, options);
  if (description) page.pushOperators(endMarkedContent());
}
