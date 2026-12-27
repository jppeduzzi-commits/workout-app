// Built-in exercise library for autocomplete. Before this, suggestions only
// came from your own catalog + names anyone had AI-classified, so a brand
// new account typing free text fragmented history ("DB Curl" one week,
// "Dumbbell Curl" the next). These canonical names (with the variants Josh
// asked for — cable height, RDL/deadlift variants, etc.) are offered from
// the first keystroke; picking one keeps one history per movement.
// Suggestions only — typing your own name still works exactly as before.
export const BUILTIN_EXERCISES = [
  // Chest
  "Barbell Bench Press", "Incline Barbell Bench Press", "Decline Barbell Bench Press",
  "Dumbbell Bench Press", "Incline Dumbbell Bench Press", "Decline Dumbbell Bench Press",
  "Machine Chest Press", "Incline Machine Chest Press", "Smith Machine Bench Press",
  "Cable Fly", "Low Cable Fly", "High Cable Fly", "Pec Deck", "Dumbbell Fly",
  "Incline Dumbbell Fly", "Push-Up", "Weighted Push-Up", "Deficit Push-Up",
  "Dips", "Weighted Dips", "Machine Dips", "Assisted Dips",
  // Back
  "Conventional Deadlift", "Sumo Deadlift", "Trap Bar Deadlift", "Romanian Deadlift",
  "Barbell Romanian Deadlift", "Dumbbell Romanian Deadlift", "Deficit Romanian Deadlift",
  "Stiff Leg Deadlift", "Good Morning", "Barbell Row", "Pendlay Row", "Dumbbell Row",
  "Single Arm Dumbbell Row", "Chest Supported Row", "Machine Row", "Seated Cable Row",
  "Wide Grip Cable Row", "T-Bar Row", "Lat Pulldown", "Wide Grip Lat Pulldown",
  "Close Grip Lat Pulldown", "Single Arm Lat Pulldown", "Pull-Up", "Weighted Pull-Up",
  "Chin-Up", "Weighted Chin-Up", "Assisted Pull-Up", "Inverted Row", "Face Pull",
  "Straight Arm Pulldown", "Cable Pullover", "Dumbbell Pullover", "Shrug",
  "Barbell Shrug", "Dumbbell Shrug", "Hyperextension", "Back Extension",
  // Shoulders
  "Overhead Press", "Barbell Overhead Press", "Dumbbell Shoulder Press",
  "Seated Dumbbell Shoulder Press", "Machine Shoulder Press", "Arnold Press",
  "Push Press", "Cable Lateral Raise", "Low Cable Lateral Raise", "High Cable Lateral Raise",
  "Dumbbell Lateral Raise", "Machine Lateral Raise", "Leaning Lateral Raise",
  "Rear Delt Fly", "Cable Rear Delt Fly", "Reverse Pec Deck", "Upright Row",
  "Cable Upright Row", "Front Raise", "Cable Front Raise", "Handstand Push-Up",
  // Legs
  "Barbell Back Squat", "Front Squat", "Hack Squat", "Machine Hack Squat",
  "Smith Machine Squat", "Leg Press", "Bulgarian Split Squat", "Walking Lunge",
  "Reverse Lunge", "Forward Lunge", "Dumbbell Lunge", "Leg Extension",
  "Single Leg Extension", "Seated Leg Curl", "Lying Leg Curl", "Standing Leg Curl",
  "Nordic Curl", "Hip Thrust", "Barbell Hip Thrust", "Glute Bridge",
  "Cable Kickback", "Hip Abduction", "Hip Adduction", "Standing Calf Raise",
  "Seated Calf Raise", "Leg Press Calf Raise", "Single Leg Calf Raise",
  "Pendulum Squat", "Belt Squat", "Goblet Squat", "Box Squat", "Pause Squat",
  "Sissy Squat", "Step-Up", "Box Jump", "Sled Push", "Sled Pull",
  // Biceps
  "Barbell Curl", "EZ Bar Curl", "Dumbbell Curl", "Alternating Dumbbell Curl",
  "Incline Dumbbell Curl", "Preacher Curl", "Machine Preacher Curl", "Cable Curl",
  "Low Cable Curl", "High Cable Curl", "Hammer Curl", "Cable Hammer Curl",
  "Rope Hammer Curl", "Concentration Curl", "Spider Curl", "Bayesian Cable Curl",
  "Reverse Curl", "Wrist Curl", "Reverse Wrist Curl",
  // Triceps
  "Cable Pushdown", "Rope Pushdown", "Straight Bar Pushdown", "Overhead Cable Extension",
  "Single Arm Cable Extension", "Skull Crusher", "EZ Bar Skull Crusher",
  "Dumbbell Skull Crusher", "Close Grip Bench Press", "JM Press", "Tricep Kickback",
  "Cable Kickback Extension", "Machine Tricep Extension", "Bench Dip",
  // Core / conditioning
  "Cable Crunch", "Crunch", "Sit-Up", "Hanging Leg Raise", "Hanging Knee Raise",
  "Ab Wheel Rollout", "Plank", "Side Plank", "Russian Twist", "Woodchopper",
  "Dead Bug", "Farmer's Carry", "Suitcase Carry", "Battle Ropes",
];
