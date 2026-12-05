/**
 * Global Inventory Report — charts and downloads (Catalog page, staff).
 * Chart.js is loaded in the page <head>; jsPDF is loaded only when "Download report (PDF)" is clicked.
 *
 *   Bar chart    copies of each category, split by status (available / borrowed / on hold / damaged or lost)
 *   Line chart   copies added per month and the running total, for the last 12 months
 *   Gantt chart  the latest borrowings of the books in the report: from the borrow date to the return (or due) date
 *
 * Every chart has a "PNG" button; "Download report (PDF)" puts the report figures and all three charts in one PDF.
 * The charts always follow the current search, because the page passes the same books it shows in the table.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { getErrorMessage, getLibraryTodayDateString, setButtonLoading, showToast } from '../../core/user-interface-helpers.js';

const STATUS_COLOURS = { available: '#2f7d5b', borrowed: '#d08a2c', on_hold: '#3f6fb5', damaged_or_lost: '#b84a3f' };
const GANTT_COLOURS = { returned: '#2f7d5b', borrowed: '#3f6fb5', overdue: '#b84a3f', lost: '#6b6b6b' };
const DAY_IN_MILLISECONDS = 86400000;
const drawnCharts = {};
let lastReportFigures = [];

// Charts are drawn on a transparent canvas; this paints it white so downloaded PNGs and the PDF look right
const whiteBackgroundPlugin = {
  id: 'whiteBackground',
  beforeDraw(chart) {
    const { ctx, width, height } = chart;
    ctx.save();
    ctx.globalCompositeOperation = 'destination-over';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  },
};

/** Draw (or redraw) one chart on its canvas */
function drawChart(chartKey, canvasId, chartConfig) {
  drawnCharts[chartKey]?.destroy();
  chartConfig.plugins = [whiteBackgroundPlugin];
  chartConfig.options = { responsive: true, maintainAspectRatio: false, animation: false, ...chartConfig.options };
  drawnCharts[chartKey] = new window.Chart(document.getElementById(canvasId), chartConfig);
}

/* ---------------- Bar chart: copies by category and status ---------------- */
function drawCategoryStatusChart(books) {
  const categories = [...new Set(books.map((book) => book.category || 'Uncategorised'))].sort();
  const countCopies = (category, itemStatuses) => books
    .filter((book) => (book.category || 'Uncategorised') === category)
    .flatMap((book) => book.book_items)
    .filter((bookItem) => itemStatuses.includes(bookItem.item_status)).length;
  const statusGroups = [
    { label: 'Available', itemStatuses: ['available'], colour: STATUS_COLOURS.available },
    { label: 'Borrowed', itemStatuses: ['borrowed'], colour: STATUS_COLOURS.borrowed },
    { label: 'On hold', itemStatuses: ['on_hold'], colour: STATUS_COLOURS.on_hold },
    { label: 'Damaged / lost', itemStatuses: ['damaged', 'lost'], colour: STATUS_COLOURS.damaged_or_lost },
  ];
  drawChart('category', 'category-status-chart', {
    type: 'bar',
    data: {
      labels: categories,
      datasets: statusGroups.map((statusGroup) => ({
        label: statusGroup.label, backgroundColor: statusGroup.colour,
        data: categories.map((category) => countCopies(category, statusGroup.itemStatuses)),
      })),
    },
    options: {
      scales: { x: { stacked: true }, y: { stacked: true, beginAtZero: true, ticks: { precision: 0 }, title: { display: true, text: 'Copies' } } },
      plugins: { legend: { position: 'bottom' } },
    },
  });
}

/* ---------------- Line chart: copies added per month (last 12 months) ---------------- */
function drawAcquisitionTrendChart(books) {
  const allCopies = books.flatMap((book) => book.book_items);
  const monthKeyOf = (dateValue) => String(dateValue).slice(0, 7); // "2026-11"
  const today = new Date(`${getLibraryTodayDateString()}T00:00:00`);
  const monthKeys = Array.from({ length: 12 }, (_, monthIndex) => {
    const monthDate = new Date(today.getFullYear(), today.getMonth() - 11 + monthIndex, 1);
    return `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, '0')}`;
  });
  const addedDateOf = (bookItem) => bookItem.acquired_date || bookItem.created_at;
  const copiesAddedPerMonth = monthKeys.map((monthKey) => allCopies.filter((bookItem) => monthKeyOf(addedDateOf(bookItem)) === monthKey).length);
  const runningTotalPerMonth = monthKeys.map((monthKey) => allCopies.filter((bookItem) => monthKeyOf(addedDateOf(bookItem)) <= monthKey).length);

  drawChart('trend', 'acquisition-trend-chart', {
    type: 'line',
    data: {
      labels: monthKeys.map((monthKey) => new Date(`${monthKey}-01T00:00:00`).toLocaleDateString('en-MY', { month: 'short', year: '2-digit' })),
      datasets: [
        { label: 'Copies added that month', data: copiesAddedPerMonth, borderColor: STATUS_COLOURS.borrowed, backgroundColor: STATUS_COLOURS.borrowed, tension: 0.25 },
        { label: 'Total copies in the library', data: runningTotalPerMonth, borderColor: STATUS_COLOURS.on_hold, backgroundColor: STATUS_COLOURS.on_hold, tension: 0.25 },
      ],
    },
    options: {
      scales: { y: { beginAtZero: true, ticks: { precision: 0 }, title: { display: true, text: 'Copies' } } },
      plugins: { legend: { position: 'bottom' } },
    },
  });
}

/* ---------------- Gantt chart: latest borrowings of the books in this report ---------------- */
async function drawBorrowingTimelineChart(books) {
  const bookIdsInReport = new Set(books.map((book) => book.id));
  const { data: borrowings, error } = await supabaseClient.from('borrowings')
    .select('borrowed_at, due_date, returned_at, borrowing_status, book_items(item_barcode, book_id, books(title))')
    .order('borrowed_at', { ascending: false }).limit(200);
  if (error) throw error;

  const now = Date.now();
  const timelineRows = borrowings
    .filter((borrowing) => bookIdsInReport.has(borrowing.book_items?.book_id))
    .slice(0, 12)
    .reverse() // oldest at the top
    .map((borrowing) => {
      const startTime = new Date(borrowing.borrowed_at).getTime();
      const dueTime = new Date(`${borrowing.due_date}T23:59:00`).getTime();
      const endTime = borrowing.returned_at ? new Date(borrowing.returned_at).getTime() : Math.max(dueTime, now);
      const timelineStatus = borrowing.borrowing_status === 'borrowed' && dueTime < now ? 'overdue' : borrowing.borrowing_status;
      const shortTitle = (borrowing.book_items?.books?.title || 'Book').slice(0, 28);
      return { label: `${shortTitle} (${borrowing.book_items?.item_barcode || '—'})`, startTime, endTime: Math.max(endTime, startTime + DAY_IN_MILLISECONDS / 2), timelineStatus };
    });

  document.getElementById('borrowing-timeline-empty').hidden = timelineRows.length > 0;
  drawChart('timeline', 'borrowing-timeline-chart', {
    type: 'bar',
    data: {
      labels: timelineRows.map((timelineRow) => timelineRow.label),
      datasets: [{
        label: 'Borrowing period',
        data: timelineRows.map((timelineRow) => [timelineRow.startTime, timelineRow.endTime]),
        backgroundColor: timelineRows.map((timelineRow) => GANTT_COLOURS[timelineRow.timelineStatus] || GANTT_COLOURS.borrowed),
        borderSkipped: false, borderRadius: 4,
      }],
    },
    options: {
      indexAxis: 'y',
      scales: {
        x: {
          type: 'linear',
          min: timelineRows.length ? Math.min(...timelineRows.map((timelineRow) => timelineRow.startTime)) - DAY_IN_MILLISECONDS : undefined,
          ticks: { callback: (tickValue) => new Date(tickValue).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' }), maxTicksLimit: 8 },
        },
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (tooltipItem) => {
              const timelineRow = timelineRows[tooltipItem.dataIndex];
              const formatDay = (timeValue) => new Date(timeValue).toLocaleDateString('en-MY', { day: 'numeric', month: 'short', year: 'numeric' });
              return `${formatDay(timelineRow.startTime)} → ${formatDay(timelineRow.endTime)} (${timelineRow.timelineStatus})`;
            },
          },
        },
      },
    },
  });
}

/**
 * Draw all three charts for the books in the report.
 * reportFigures: the summary numbers shown above the charts ({ value, label }), used in the PDF.
 */
export async function drawInventoryCharts(books, reportFigures) {
  const chartsCard = document.getElementById('inventory-charts-card');
  const chartsMessage = document.getElementById('charts-message');
  lastReportFigures = reportFigures;
  chartsCard.hidden = false;
  const hasChartLibrary = Boolean(window.Chart);
  chartsCard.querySelector('.chart-grid').hidden = !hasChartLibrary;
  document.getElementById('download-report-pdf-button').hidden = !hasChartLibrary;
  if (!hasChartLibrary) {
    chartsMessage.textContent = 'The charts could not load (no internet connection to the chart library). The report table below still works.';
    chartsMessage.hidden = false;
    return;
  }
  chartsMessage.hidden = true;
  drawCategoryStatusChart(books);
  drawAcquisitionTrendChart(books);
  try {
    await drawBorrowingTimelineChart(books);
  } catch (timelineError) {
    chartsMessage.textContent = `Borrowing timeline: ${getErrorMessage(timelineError)}`;
    chartsMessage.hidden = false;
  }
}

/* ---------------- Downloads ---------------- */
const CHART_FILE_NAMES = { category: 'copies-by-category', trend: 'acquisition-trend', timeline: 'borrowing-timeline' };

function downloadFile(fileUrl, fileName) {
  const downloadLink = document.createElement('a');
  downloadLink.href = fileUrl;
  downloadLink.download = fileName;
  document.body.append(downloadLink);
  downloadLink.click();
  downloadLink.remove();
}

/** "PNG" button under a chart */
function downloadChartAsPng(chartKey) {
  const chart = drawnCharts[chartKey];
  if (!chart) return showToast('The chart is not ready yet.', 'warning');
  downloadFile(chart.toBase64Image('image/png', 1), `${CHART_FILE_NAMES[chartKey]}-${getLibraryTodayDateString()}.png`);
}

/** Load jsPDF the first time it is needed */
function loadPdfLibrary() {
  if (window.jspdf) return Promise.resolve(window.jspdf);
  return new Promise((resolve, reject) => {
    const scriptElement = document.createElement('script');
    scriptElement.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
    scriptElement.onload = () => resolve(window.jspdf);
    scriptElement.onerror = () => reject(new Error('The PDF library could not load. Check your internet connection, or download the charts as PNG.'));
    document.head.append(scriptElement);
  });
}

/** "Download report (PDF)": title, date, report figures, then the three charts */
async function downloadReportAsPdf(downloadButton) {
  if (!Object.keys(drawnCharts).length) return showToast('The charts are not ready yet.', 'warning');
  setButtonLoading(downloadButton, true, 'Making PDF…');
  try {
    const { jsPDF } = await loadPdfLibrary();
    const pdfDocument = new jsPDF({ unit: 'mm', format: 'a4' });
    const pageWidth = 210;
    const margin = 15;
    let cursorY = 20;

    pdfDocument.setFontSize(16);
    pdfDocument.text('Library Tracker — Global Inventory Report', margin, cursorY);
    pdfDocument.setFontSize(10);
    cursorY += 7;
    pdfDocument.text(`Generated ${new Date().toLocaleString('en-MY')}`, margin, cursorY);
    cursorY += 8;
    lastReportFigures.forEach((reportFigure) => {
      pdfDocument.text(`${reportFigure.label}: ${reportFigure.value}`, margin, cursorY);
      cursorY += 5.5;
    });

    for (const [chartKey, chartTitle] of [['category', 'Copies by category and status'], ['trend', 'Copies added per month (last 12 months)'], ['timeline', 'Borrowing timeline (latest borrowings)']]) {
      const chart = drawnCharts[chartKey];
      if (!chart) continue;
      const imageWidth = pageWidth - margin * 2;
      const imageHeight = imageWidth * (chart.height / chart.width);
      if (cursorY + imageHeight + 10 > 285) { pdfDocument.addPage(); cursorY = 20; }
      cursorY += 6;
      pdfDocument.setFontSize(12);
      pdfDocument.text(chartTitle, margin, cursorY);
      cursorY += 3;
      pdfDocument.addImage(chart.toBase64Image('image/png', 1), 'PNG', margin, cursorY, imageWidth, imageHeight);
      cursorY += imageHeight + 4;
    }
    pdfDocument.save(`global-inventory-report-${getLibraryTodayDateString()}.pdf`);
  } catch (pdfError) {
    showToast(getErrorMessage(pdfError), 'error');
  } finally {
    setButtonLoading(downloadButton, false);
  }
}

document.getElementById('inventory-charts-card').addEventListener('click', (event) => {
  const pngButton = event.target.closest('[data-download-chart]');
  if (pngButton) downloadChartAsPng(pngButton.dataset.downloadChart);
  const pdfButton = event.target.closest('#download-report-pdf-button');
  if (pdfButton) downloadReportAsPdf(pdfButton);
});
