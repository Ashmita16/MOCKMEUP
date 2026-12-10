import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import AuthenticatedPageHeader from "../../AuthenticatedPageHeader";
import "./Aptitude.css";

export default function Aptitude() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");

  const arithmeticTopics = [
    { name: "PROBLEMS ON TRAINS" },
    { name: "TIME AND DISTANCE" },
    { name: "HEIGHT AND DISTANCE" },
    { name: "TIME AND WORK" },
    { name: "SIMPLE INTEREST" },
    { name: "COMPOUND INTEREST" },
    { name: "PROFIT AND LOSS" },
    { name: "PARTNERSHIP" },
    { name: "PERCENTAGE" },
    { name: "PROBLEMS ON AGES" },
    { name: "CALENDER" },
    { name: "CLOCK" },
    { name: "AVERAGE" },
    { name: "AREA" },
    { name: "VOLUME AND SURFACE AREA" },
    { name: "PERMUTATION AND COMBINATION" },
    { name: "NUMBER" },
    { name: "PROBLEMS ON NUMBER" },
    { name: "PROBLEMS ON H.C.F AND L.C.M" },
    { name: "DECIMAL FRACTION" },
    { name: "SIMPLIFICATION" },
    { name: "SQUARE ROOT AND CUBE ROOT" },
    { name: "SURDS AND INDICES" },
    { name: "RATIO AND PROPORTION" },
    { name: "CHAIN RULE" },
    { name: "PIPES AND CISTERN" },
    { name: "BOATS AND STREAMS" },
    { name: "ALLIGATION OR MIXTURE" },
    { name: "LOGARITHM" },
    { name: "RACES AND GAMES" },
    { name: "STOCKS AND SHARES" },
    { name: "PROBABILITY" },
    { name: "TRUE DISCOUNT" },
    { name: "BANKERS DISCOUNT" },
    { name: "ODD MAN OUT AND SERIES" },
    { name: "MISCELLANEOUS QUESTION" },
  ];

  const dataInterpretationSections = [
    "TABLE CHARTS",
    "BAR CHARTS",
    "LINE CHARTS",
    "PIE CHARTS",
  ];

  const filteredArithmeticTopics = arithmeticTopics.filter((topic) =>
    topic.name.toLowerCase().includes(search.toLowerCase())
  );

  const filteredDataInterpretationSections = dataInterpretationSections.filter(
    (section) => section.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="aptitude-page">
      <AuthenticatedPageHeader
        backLabel="Back"
        onBack={() => navigate("/dashboard")}
      />

      <div className="aptitude-container">
        <h1>APTITUDE PRACTICE</h1>
        <p>Sharpen your skills, challenge your thinking, and prepare for your next interview.</p>

        <div className="search-box">
          <input
            type="text"
            placeholder="Search topics or sections..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="section-group">
          <section className="topic-section">
            <div className="section-header">
              <h2>ARITHMETIC APTITUDE</h2>
            </div>

            {filteredArithmeticTopics.length > 0 ? (
              <div className="topics-grid">
                {filteredArithmeticTopics.map((topic) => (
                  <div className="topic-card" key={topic.name}>
                    <h3>{topic.name}</h3>

                    <button
                      onClick={() =>
                        navigate("/interview", {
                          state: {
                            category: "Aptitude",
                            topic: topic.name,
                          },
                        })
                      }
                    >
                      Start Practice
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="empty-state">No arithmetic topics match your search</p>
            )}
          </section>

          <section className="topic-section">
            <div className="section-header">
              <h2>DATA INTERPRETATION</h2>
            </div>

            {filteredDataInterpretationSections.length > 0 ? (
              <div className="topics-grid">
                {filteredDataInterpretationSections.map((section) => (
                  <div className="topic-card di-card" key={section}>
                    <h3>{section}</h3>

                    <button
                      onClick={() =>
                        navigate("/interview", {
                          state: {
                            category: "Data Interpretation",
                            topic: section,
                          },
                        })
                      }
                    >
                      Start Practice
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="empty-state">No data interpretation sections match your search</p>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}