use std::{fs, path::Path};

use lopdf::{Document, Object, Stream, decode_text_string, dictionary};
use rd_format::{PdfMark, annotated_pdf};

fn fixture(path: &Path) {
    let mut doc = Document::with_version("1.7");
    let pages = doc.new_object_id();
    let font = doc.add_object(dictionary! {
        "Type" => "Font", "Subtype" => "Type1", "BaseFont" => "Helvetica"
    });
    let resources = doc.add_object(dictionary! { "Font" => dictionary! { "F1" => font } });
    let content = doc.add_object(Stream::new(
        dictionary! {},
        b"0 0 m 140 90 l S BT /F1 12 Tf 5 50 Td (Original vector text) Tj ET".to_vec(),
    ));
    let old = doc.add_object(dictionary! {
        "Type" => "Annot", "Subtype" => "Text", "Contents" => lopdf::text_string("Previous note"),
        "Rect" => vec![0.into(), 10.into(), 5.into(), 15.into()]
    });
    let shared = doc.add_object(vec![old.into()]);
    let mut kids = Vec::new();
    // The last, unmarked page shares its indirect annotation array with two marked pages.
    for (i, rotation) in [Some(0), None, Some(180), Some(-90), Some(0)]
        .into_iter()
        .enumerate()
    {
        let mut page = dictionary! { "Type" => "Page", "Parent" => pages, "Contents" => content };
        if let Some(rotation) = rotation {
            page.set("Rotate", rotation);
        }
        match i {
            0 | 1 | 4 => page.set("Annots", shared),
            2 => page.set("Annots", vec![old.into()]),
            _ => {}
        }
        if i == 3 {
            page.set("UserUnit", 2);
        }
        kids.push(Object::Reference(doc.add_object(page)));
    }
    doc.objects.insert(
        pages,
        dictionary! {
            "Type" => "Pages", "Kids" => kids, "Count" => 5, "Rotate" => 90,
            "MediaBox" => vec![(-50).into(),(-30).into(),180.into(),130.into()],
            "CropBox" => vec![(-20).into(),10.into(),200.into(),110.into()],
            "Resources" => resources
        }
        .into(),
    );
    let root = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages });
    doc.trailer.set("Root", root);
    doc.save(path).unwrap();
}

fn marks() -> Vec<PdfMark> {
    (0..4)
        .map(|page| PdfMark {
            page,
            points: None,
            rect: [0.125, 0.25, 0.625, 0.75],
            lines: Vec::new(),
            style: Default::default(),
            color: [1., 1., 0.],
            quote: "原文 – café".into(),
            note: "阅读笔记 🖋".into(),
        })
        .collect()
}

fn coords(obj: &Object) -> Vec<f32> {
    obj.as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_float().unwrap())
        .collect()
}

#[test]
fn highlights_append_to_original_vectors_and_map_all_four_page_rotations() {
    let dir = tempfile::tempdir().unwrap();
    let blob = dir.path().join("original-blob");
    fixture(&blob);
    let input = fs::read(&blob).unwrap();
    let mut marks = marks();
    marks[1].note.clear();
    let result = annotated_pdf(&blob, &marks).unwrap();
    assert!(result.starts_with(&input));
    assert_eq!(fs::read(&blob).unwrap(), input);
    let before = Document::load_mem(&input).unwrap();
    let after = Document::load_mem(&result).unwrap();
    assert_eq!(after.get_pages(), before.get_pages());
    let expected = [
        [5., 85., 105., 85., 5., 35., 105., 35.],
        [30., 22.5, 30., 72.5, 130., 22.5, 130., 72.5],
        [155., 35., 55., 35., 155., 85., 55., 85.],
        [130., 97.5, 130., 47.5, 30., 97.5, 30., 47.5],
    ];
    for (n, page) in after.page_iter().enumerate() {
        assert_eq!(before.get_page_content(page), after.get_page_content(page));
        assert!(
            after
                .extract_text(&[(n + 1) as u32])
                .unwrap()
                .contains("Original vector text")
        );
        let mut page_after = after.get_dictionary(page).unwrap().clone();
        let mut page_before = before.get_dictionary(page).unwrap().clone();
        page_after.remove(b"Annots");
        page_before.remove(b"Annots");
        assert_eq!(page_before, page_after);
        let orig = before.get_page_annotations(page).unwrap();
        let annots = after.get_page_annotations(page).unwrap();
        assert_eq!(orig, &annots[..orig.len()]);
        assert_eq!(annots.len(), orig.len() + usize::from(n < marks.len()));
        if n == marks.len() {
            continue;
        }
        let a = annots.last().unwrap();
        assert_eq!(a.get(b"Subtype").unwrap().as_name().unwrap(), b"Highlight");
        assert_eq!(a.get(b"P").unwrap().as_reference().unwrap(), page);
        let quad = expected[n];
        assert_eq!(coords(a.get(b"QuadPoints").unwrap()), quad);
        let [x0, y0, _, _, _, _, x1, y1] = quad;
        assert_eq!(
            coords(a.get(b"Rect").unwrap()),
            [x0.min(x1), y0.min(y1), x0.max(x1), y0.max(y1)]
        );
        assert_eq!(coords(a.get(b"C").unwrap()), marks[n].color);
        assert_eq!(
            decode_text_string(a.get(b"Subj").unwrap()).unwrap(),
            marks[n].quote
        );
        let contents = if n == 1 {
            &marks[n].quote
        } else {
            &marks[n].note
        };
        assert_eq!(
            &decode_text_string(a.get(b"Contents").unwrap()).unwrap(),
            contents
        );
        assert!(
            a.get(b"AP")
                .unwrap()
                .as_dict()
                .unwrap()
                .get_deref(b"N", &after)
                .unwrap()
                .as_stream()
                .is_ok()
        );
    }
    // A second export from an existing incremental revision keeps the earlier marks.
    fs::write(&blob, &result).unwrap();
    let again = annotated_pdf(&blob, &marks[..1]).unwrap();
    assert!(again.starts_with(&result));
    let reopened = Document::load_mem(&again).unwrap();
    assert_eq!(
        reopened
            .get_page_annotations(reopened.page_iter().next().unwrap())
            .unwrap()
            .len(),
        3
    );
}

#[test]
fn empty_export_is_byte_exact_and_invalid_marks_are_rejected() {
    let dir = tempfile::tempdir().unwrap();
    let blob = dir.path().join("original");
    fixture(&blob);
    let original = fs::read(&blob).unwrap();
    assert_eq!(annotated_pdf(&blob, &[]).unwrap(), original);
    let mut mark = marks().remove(0);
    for rect in [
        [0., 0., 0., 1.],
        [0.2, 0.8, 0.3, 0.7],
        [-0.1, 0., 1., 1.],
        [0., f32::NAN, 1., 1.],
    ] {
        mark.rect = rect;
        assert!(annotated_pdf(&blob, std::slice::from_ref(&mark)).is_err());
    }
    mark.rect = [0., 0., 1., 1.];
    mark.page = 5;
    assert!(annotated_pdf(&blob, std::slice::from_ref(&mark)).is_err());
    mark.page = 0;
    mark.color[0] = f32::INFINITY;
    assert!(annotated_pdf(&blob, &[mark]).is_err());
    assert_eq!(fs::read(&blob).unwrap(), original);
    fs::write(&blob, b"plain text").unwrap();
    assert!(annotated_pdf(&blob, &[]).is_err());
}

#[test]
#[cfg(feature = "local-tools")]
#[ignore = "requires Poppler pdftocairo"]
fn poppler_paints_highlights_inside_the_same_display_rect_on_every_rotation() {
    let dir = tempfile::tempdir().unwrap();
    let original = dir.path().join("source");
    let copy = dir.path().join("copy");
    fixture(&original);
    let marks = marks();
    fs::write(&copy, annotated_pdf(&original, &marks).unwrap()).unwrap();
    for (source, prefix) in [(&original, "before"), (&copy, "after")] {
        let result = std::process::Command::new("pdftocairo")
            .args(["-png", "-cropbox", "-r", "108", "-l", "4"])
            .arg(source)
            .arg(dir.path().join(prefix))
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
    }
    for m in marks {
        let image = |prefix: &str| {
            image::open(dir.path().join(format!("{prefix}-{}.png", m.page + 1)))
                .unwrap()
                .into_rgb8()
        };
        let (before, after) = (image("before"), image("after"));
        assert_eq!(before.dimensions(), after.dimensions());
        let (w, h) = before.dimensions();
        let mut area = 0;
        for (x, y, p) in after.enumerate_pixels() {
            if before.get_pixel(x, y)[2].saturating_sub(p[2]) < 20 {
                continue;
            }
            let (u, v) = ((x as f32 + 0.5) / w as f32, (y as f32 + 0.5) / h as f32);
            let [l, t, r, b] = m.rect;
            assert!(
                u >= l - 0.015 && u <= r + 0.015 && v >= t - 0.015 && v <= b + 0.015,
                "page {}, pixel {u},{v}",
                m.page
            );
            area += 1;
        }
        assert!(
            area as f32 > (w * h) as f32 * 0.20,
            "page {}, changed {area}/{w}×{h}",
            m.page
        );
    }
}

#[test]
fn graphic_and_strikeout_annotations_are_editable_vector_objects() {
    use rd_format::PdfMarkStyle::{Arrow, Line, Rectangle, Sticky, Strikeout};
    let dir = tempfile::tempdir().unwrap();
    let blob = dir.path().join("original");
    fixture(&blob);
    let mut marks = marks();
    marks.push(marks[0].clone());
    for (index, (mark, style)) in marks
        .iter_mut()
        .zip([Arrow, Line, Rectangle, Sticky, Strikeout])
        .enumerate()
    {
        mark.page = 0;
        mark.style = style;
        if index < 2 {
            mark.points = Some([0.625, 0.25, 0.125, 0.75]);
        }
    }
    let pdf = Document::load_mem(&annotated_pdf(&blob, &marks).unwrap()).unwrap();
    let page = pdf.get_pages()[&1];
    let rows = pdf.get_page_annotations(page).unwrap();
    let fresh = &rows[rows.len() - 5..];
    for (row, subtype) in fresh.iter().zip([
        b"Line".as_slice(),
        b"Line",
        b"Square",
        b"Text",
        b"StrikeOut",
    ]) {
        assert_eq!(row.get(b"Subtype").unwrap().as_name().unwrap(), subtype);
        assert!(row.get(b"AP").unwrap().as_dict().unwrap().get(b"N").is_ok());
    }
    assert_eq!(
        coords(fresh[0].get(b"L").unwrap()),
        vec![105., 85., 5., 35.]
    );
    assert_eq!(
        fresh[0].get(b"LE").unwrap().as_array().unwrap()[1]
            .as_name()
            .unwrap(),
        b"OpenArrow"
    );
    assert!(fresh[4].get(b"QuadPoints").is_ok());
}
