// Stand-in for the Tableau Extensions API, so the page runs on its own.
// It answers the app's one query from a snapshot of Sample - Superstore (src/data.js).
window.tableau = { extensions: {
  initializeAsync: function () { return Promise.resolve(); },
  workbook: { getAllDataSourcesAsync: function () { return Promise.resolve([{ name: 'Sample - Superstore', id: 'snapshot',
    queryAsync: function () { return Promise.resolve({ data: window.__MOCK.lines }); } }]); } }
} };
