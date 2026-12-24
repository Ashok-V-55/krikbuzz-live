export function createDefaultTeams() {
  return {
    home: {
      code: "DEC",
      name: "Deccan Royals",
      shortName: "DEC",
      color: "#10B981",
      players: [
        { id: "H01", name: "A. Deshmukh", role: "bat" },
        { id: "H02", name: "R. Verma", role: "bat" },
        { id: "H03", name: "K. Iyer", role: "bat" },
        { id: "H04", name: "S. Kulkarni", role: "wk" },
        { id: "H05", name: "V. Reddy", role: "all" },
        { id: "H06", name: "M. Rathore", role: "all" },
        { id: "H07", name: "D. Patel", role: "all" },
        { id: "H08", name: "P. Rao", role: "bowl" },
        { id: "H09", name: "N. Shetty", role: "bowl" },
        { id: "H10", name: "T. Ghosh", role: "bowl" },
        { id: "H11", name: "Y. Khan", role: "bowl" },
      ],
    },
    away: {
      code: "CST",
      name: "Coastal Titans",
      shortName: "CST",
      color: "#F59E0B",
      players: [
        { id: "A01", name: "J. Nair", role: "bat" },
        { id: "A02", name: "H. Menon", role: "bat" },
        { id: "A03", name: "C. Bhat", role: "wk" },
        { id: "A04", name: "A. Bose", role: "bat" },
        { id: "A05", name: "R. Chawla", role: "all" },
        { id: "A06", name: "S. Pillai", role: "all" },
        { id: "A07", name: "K. Sundar", role: "all" },
        { id: "A08", name: "G. Menon", role: "bowl" },
        { id: "A09", name: "F. Shaikh", role: "bowl" },
        { id: "A10", name: "B. Joshi", role: "bowl" },
        { id: "A11", name: "L. Das", role: "bowl" },
      ],
    },
  };
}
