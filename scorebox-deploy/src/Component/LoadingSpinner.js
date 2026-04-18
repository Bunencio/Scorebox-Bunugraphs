import React from 'react';
import '../CSS/LoadingSpinner.css';

const LoadingSpinner = () => {
  return (
    <div className="loading-container">
      <img
        src="https://images.emojiterra.com/google/noto-emoji/animated-emoji/26be.gif"
        alt="Loading..."
        className="loading-gif"
      />
      <p className="loading-text">Loading...</p>
    </div>
  );
};

export default LoadingSpinner;
