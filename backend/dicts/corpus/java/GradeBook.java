import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public class GradeBook {
    private final Map<String, List<Integer>> scores = new HashMap<>();

    public void record(String student, int score) {
        scores.computeIfAbsent(student, k -> new ArrayList<>()).add(score);
    }

    public double average(String student) {
        List<Integer> list = scores.getOrDefault(student, List.of());
        if (list.isEmpty()) {
            return 0.0;
        }
        return list.stream().mapToInt(Integer::intValue).average().orElse(0.0);
    }

    public static void main(String[] args) {
        GradeBook book = new GradeBook();
        book.record("Asha", 88);
        book.record("Asha", 94);
        System.out.println("Average: " + book.average("Asha"));
    }
}
